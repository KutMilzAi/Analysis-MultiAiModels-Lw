/* Digits Worker Manager
   Manages Web Worker communication and provides easy API for digit analysis
*/

(function(global) {
  'use strict';

  class DigitsWorkerManager {
    constructor() {
      this.worker = null;
      this.pendingRequests = new Map();
      this.requestId = 0;
      this.isSupported = typeof Worker !== 'undefined';
      this.workerReady = false;
      this.analysisCache = new Map();
      this.cacheTimeout = 1000; // Cache results for 1 second
      
      this.init();
    }

    init() {
      if (!this.isSupported) {
        console.warn('[DigitsWorker] Web Workers not supported, falling back to main thread');
        return;
      }

      try {
        // Load worker as separate file
        // Note: Worker file must be in same directory or use absolute path
        const workerPath = 'digits-worker.js';
        this.worker = new Worker(workerPath);

        this.worker.onmessage = (e) => this.handleWorkerMessage(e);
        this.worker.onerror = (error) => {
          console.error('[DigitsWorker] Worker error:', error);
          this.workerReady = false;
        };

        this.workerReady = true;
        console.log('[DigitsWorker] Worker initialized successfully');
      } catch (error) {
        console.error('[DigitsWorker] Failed to initialize worker:', error);
        this.isSupported = false;
      }
    }

    handleWorkerMessage(e) {
      const { type, result, error, requestId, timestamp } = e.data;

      if (type === 'ERROR') {
        console.error('[DigitsWorker] Worker error:', error);
        const request = this.pendingRequests.get(requestId);
        if (request) {
          request.reject(new Error(error));
          this.pendingRequests.delete(requestId);
        }
        return;
      }

      const request = this.pendingRequests.get(requestId);
      if (!request) return;

      if (type === 'ANALYSIS_RESULT' || type === 'PATTERNS_RESULT') {
        // Cache result
        const cacheKey = this.getCacheKey(request.data);
        this.analysisCache.set(cacheKey, {
          result,
          timestamp: Date.now()
        });

        request.resolve(result);
        this.pendingRequests.delete(requestId);
      }
    }

    getCacheKey(data) {
      // Create cache key from digits array
      const digits = data.digits || [];
      const key = `${digits.slice(-50).join(',')}_${data.options?.barrier || 'null'}_${data.options?.tradeDirection || 'null'}`;
      return key;
    }

    // Analyze digits with optional barrier and trade direction
    async analyzeDigits(digits, options = {}) {
      if (!digits || digits.length === 0) {
        return null;
      }

      // Check cache first
      const cacheKey = this.getCacheKey({ digits, options });
      const cached = this.analysisCache.get(cacheKey);
      if (cached && (Date.now() - cached.timestamp) < this.cacheTimeout) {
        return cached.result;
      }

      // If worker not available, use fallback
      if (!this.isSupported || !this.workerReady) {
        return this.fallbackAnalysis(digits, options);
      }

      return new Promise((resolve, reject) => {
        const requestId = ++this.requestId;
        this.pendingRequests.set(requestId, { resolve, reject, data: { digits, options } });

        try {
          this.worker.postMessage({
            type: 'ANALYZE_DIGITS',
            requestId,
            data: {
              digits: Array.isArray(digits) ? digits : [],
              options: {
                multiTimeframe: options.multiTimeframe !== false,
                barrier: options.barrier !== undefined ? options.barrier : null,
                tradeDirection: options.tradeDirection || null
              }
            }
          });

          // Timeout after 5 seconds
          setTimeout(() => {
            if (this.pendingRequests.has(requestId)) {
              this.pendingRequests.delete(requestId);
              console.warn('[DigitsWorker] Request timeout, using fallback');
              resolve(this.fallbackAnalysis(digits, options));
            }
          }, 5000);
        } catch (error) {
          this.pendingRequests.delete(requestId);
          console.warn('[DigitsWorker] PostMessage failed, using fallback:', error);
          resolve(this.fallbackAnalysis(digits, options));
        }
      });
    }

    // Fallback analysis when worker is unavailable
    fallbackAnalysis(digits, options = {}) {
      // Simplified version of the worker logic
      const total = digits.filter(d => d >= 0 && d <= 9).length;
      if (total === 0) return null;

      const digitCounts = new Array(10).fill(0);
      const transitions = Array(10).fill().map(() => new Array(10).fill(0));
      const lastDigit = digits[digits.length - 1];

      // Count frequencies and transitions
      for (let i = 0; i < digits.length; i++) {
        const digit = digits[i];
        if (digit >= 0 && digit <= 9) {
          digitCounts[digit]++;
          if (i > 0) {
            const prevDigit = digits[i - 1];
            if (prevDigit >= 0 && prevDigit <= 9) {
              transitions[prevDigit][digit]++;
            }
          }
        }
      }

      // Calculate probabilities
      const freqProbs = digitCounts.map(c => (c / total) * 100);
      const transitionProbs = new Array(10).fill(0);
      
      if (lastDigit >= 0 && lastDigit <= 9) {
        const totalTransitions = transitions[lastDigit].reduce((a, b) => a + b, 0);
        if (totalTransitions > 0) {
          for (let i = 0; i < 10; i++) {
            transitionProbs[i] = (transitions[lastDigit][i] / totalTransitions) * 100;
          }
        }
      }

      // Combine frequencies and transitions
      const scores = [];
      for (let digit = 0; digit < 10; digit++) {
        const score = (freqProbs[digit] * 0.4) + (transitionProbs[digit] * 0.6);
        scores.push({
          digit,
          probability: score,
          baseFreq: freqProbs[digit],
          transition: transitionProbs[digit],
          frequency: digitCounts[digit]
        });
      }

      scores.sort((a, b) => b.probability - a.probability);

      let result = {
        digits: scores,
        top3: scores.slice(0, 3),
        bottom3: scores.slice(-3),
        confidence: this.calculateSimpleConfidence(scores),
        lastDigit,
        totalAnalyzed: total
      };

      // Apply barrier adjustments
      if (options.barrier !== null && options.barrier !== undefined && options.tradeDirection) {
        result = this.applyBarrierAdjustments(result, options.barrier, options.tradeDirection);
      }

      return result;
    }

    calculateSimpleConfidence(scores) {
      if (!scores || scores.length === 0) return 0;
      const topScore = scores[0]?.probability || 0;
      const secondScore = scores[1]?.probability || 0;
      const gap = topScore - secondScore;
      return Math.min(100, (topScore * 0.6) + (gap * 0.4));
    }

    applyBarrierAdjustments(result, barrier, tradeDirection) {
      if (!result || !result.digits) return result;

      const safetyRange = 1;
      const adjustedDigits = result.digits.map(({ digit, probability, ...rest }) => {
        let adjustedProb = probability;

        if (tradeDirection === 'CALL') {
          if (digit > barrier + safetyRange) {
            adjustedProb *= 1.25;
          } else if (digit <= barrier + safetyRange && digit >= barrier - safetyRange) {
            adjustedProb *= 0.6;
          }
        } else if (tradeDirection === 'PUT') {
          if (digit < barrier - safetyRange) {
            adjustedProb *= 1.25;
          } else if (digit <= barrier + safetyRange && digit >= barrier - safetyRange) {
            adjustedProb *= 0.6;
          }
        }

        return {
          digit,
          probability: Math.max(0, Math.min(100, adjustedProb)),
          ...rest
        };
      });

      adjustedDigits.sort((a, b) => b.probability - a.probability);

      return {
        ...result,
        digits: adjustedDigits,
        top3: adjustedDigits.slice(0, 3),
        bottom3: adjustedDigits.slice(-3),
        barrier,
        tradeDirection
      };
    }

    // Analyze patterns
    async analyzePatterns(digits, patternLength = 3) {
      if (!this.isSupported || !this.workerReady) {
        return [];
      }

      return new Promise((resolve, reject) => {
        const requestId = ++this.requestId;
        this.pendingRequests.set(requestId, { resolve, reject });

        try {
          this.worker.postMessage({
            type: 'ANALYZE_PATTERNS',
            requestId,
            data: {
              digits: Array.isArray(digits) ? digits : [],
              patternLength
            }
          });

          setTimeout(() => {
            if (this.pendingRequests.has(requestId)) {
              this.pendingRequests.delete(requestId);
              resolve([]);
            }
          }, 5000);
        } catch (error) {
          this.pendingRequests.delete(requestId);
          resolve([]);
        }
      });
    }

    // Cleanup
    destroy() {
      if (this.worker) {
        this.worker.terminate();
        this.worker = null;
      }
      this.pendingRequests.clear();
      this.analysisCache.clear();
      this.workerReady = false;
    }
  }

  // Create singleton instance
  global.DigitsWorkerManager = DigitsWorkerManager;
  global.digitsWorkerManager = new DigitsWorkerManager();

  console.log('[DigitsWorkerManager] Initialized');
})(window);
