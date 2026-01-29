/* Digits Analysis Web Worker
   Offloads heavy digit prediction calculations to prevent UI blocking
*/

// Enhanced digit prediction with Markov chains and sequence analysis
class DigitsAnalyzer {
  constructor() {
    this.markovChain = new Map(); // Transition probabilities between digits
    this.sequencePatterns = new Map(); // Pattern recognition for sequences
    this.digitStats = {
      frequencies: new Array(10).fill(0),
      transitions: Array(10).fill().map(() => new Array(10).fill(0)),
      lastSeen: new Array(10).fill(-1),
      streaks: new Array(10).fill(0),
      maxStreaks: new Array(10).fill(0)
    };
  }

  // Analyze digit sequences with Markov chain
  analyzeSequence(digits) {
    if (!digits || digits.length < 2) return null;

    // Reset stats for fresh analysis
    this.digitStats.frequencies.fill(0);
    this.digitStats.transitions.forEach(row => row.fill(0));
    this.digitStats.lastSeen.fill(-1);
    this.digitStats.streaks.fill(0);

    // Build frequency and transition matrices
    for (let i = 0; i < digits.length; i++) {
      const digit = digits[i];
      if (digit < 0 || digit > 9) continue;

      this.digitStats.frequencies[digit]++;

      // Track transitions (Markov chain)
      if (i > 0) {
        const prevDigit = digits[i - 1];
        if (prevDigit >= 0 && prevDigit <= 9) {
          this.digitStats.transitions[prevDigit][digit]++;
        }
      }

      // Track streaks
      if (this.digitStats.lastSeen[digit] === i - 1) {
        this.digitStats.streaks[digit]++;
        this.digitStats.maxStreaks[digit] = Math.max(
          this.digitStats.maxStreaks[digit],
          this.digitStats.streaks[digit]
        );
      } else {
        this.digitStats.streaks[digit] = 1;
      }

      this.digitStats.lastSeen[digit] = i;
    }

    return this.computeProbabilities(digits);
  }

  // Compute enhanced probabilities with multiple factors
  computeProbabilities(digits) {
    const total = digits.filter(d => d >= 0 && d <= 9).length;
    if (total === 0) return null;

    const lastDigit = digits[digits.length - 1];
    const probabilities = [];
    const scores = [];

    // Calculate base frequency probabilities
    const freqProbs = this.digitStats.frequencies.map(f => (f / total) * 100);

    // Calculate transition probabilities (Markov chain)
    const transitionProbs = new Array(10).fill(0);
    if (lastDigit >= 0 && lastDigit <= 9) {
      const totalTransitions = this.digitStats.transitions[lastDigit].reduce((a, b) => a + b, 0);
      if (totalTransitions > 0) {
        for (let i = 0; i < 10; i++) {
          transitionProbs[i] = (this.digitStats.transitions[lastDigit][i] / totalTransitions) * 100;
        }
      }
    }

    // Calculate streak-based probabilities (recent patterns)
    const streakProbs = new Array(10).fill(0);
    const maxStreak = Math.max(...this.digitStats.maxStreaks);
    if (maxStreak > 0) {
      for (let i = 0; i < 10; i++) {
        // Higher probability for digits with recent streaks
        streakProbs[i] = (this.digitStats.maxStreaks[i] / maxStreak) * 50;
      }
    }

    // Calculate recency weights (more recent = higher weight)
    const recencyProbs = new Array(10).fill(0);
    const recentWindow = Math.min(20, digits.length);
    const recentDigits = digits.slice(-recentWindow);
    const recentCounts = new Array(10).fill(0);
    recentDigits.forEach(d => {
      if (d >= 0 && d <= 9) recentCounts[d]++;
    });
    const recentTotal = recentDigits.filter(d => d >= 0 && d <= 9).length;
    if (recentTotal > 0) {
      for (let i = 0; i < 10; i++) {
        recencyProbs[i] = (recentCounts[i] / recentTotal) * 100;
      }
    }

    // Calculate pattern persistence (how consistent a digit appears)
    const persistenceScores = new Array(10).fill(0);
    for (let i = 0; i < 10; i++) {
      if (this.digitStats.frequencies[i] > 0) {
        // Consistency = frequency / variance in positions
        const positions = [];
        digits.forEach((d, idx) => {
          if (d === i) positions.push(idx);
        });
        if (positions.length > 1) {
          const mean = positions.reduce((a, b) => a + b, 0) / positions.length;
          const variance = positions.reduce((sum, pos) => sum + Math.pow(pos - mean, 2), 0) / positions.length;
          const consistency = variance > 0 ? 100 / (1 + variance / 10) : 100;
          persistenceScores[i] = consistency;
        } else if (positions.length === 1) {
          persistenceScores[i] = 50; // Single occurrence
        }
      }
    }

    // Combine all factors with weighted scoring
    for (let digit = 0; digit < 10; digit++) {
      const baseFreq = freqProbs[digit];
      const transition = transitionProbs[digit];
      const streak = streakProbs[digit];
      const recency = recencyProbs[digit];
      const persistence = persistenceScores[digit];

      // Weighted combination (tuned for accuracy)
      const combinedScore = (
        baseFreq * 0.25 +        // Base frequency
        transition * 0.30 +       // Markov transition (most important)
        streak * 0.15 +            // Streak patterns
        recency * 0.20 +          // Recent occurrences
        persistence * 0.10        // Pattern persistence
      );

      scores.push({
        digit,
        score: combinedScore,
        baseFreq,
        transition,
        streak,
        recency,
        persistence,
        frequency: this.digitStats.frequencies[digit],
        maxStreak: this.digitStats.maxStreaks[digit]
      });
    }

    // Normalize scores to 0-100 range
    const maxScore = Math.max(...scores.map(s => s.score));
    if (maxScore > 0) {
      scores.forEach(s => {
        s.probability = (s.score / maxScore) * 100;
      });
    } else {
      scores.forEach(s => {
        s.probability = 10; // Equal probability if no data
      });
    }

    // Sort by probability
    scores.sort((a, b) => b.probability - a.probability);

    return {
      digits: scores,
      top3: scores.slice(0, 3),
      bottom3: scores.slice(-3),
      confidence: this.calculateConfidence(scores, digits),
      lastDigit,
      totalAnalyzed: total
    };
  }

  // Calculate confidence score based on pattern strength
  calculateConfidence(scores, digits) {
    if (digits.length < 5) return 0;

    // Pattern strength indicators
    const topScore = scores[0]?.probability || 0;
    const secondScore = scores[1]?.probability || 0;
    const scoreGap = topScore - secondScore; // Larger gap = higher confidence

    // Consistency check: how uniform are the probabilities?
    const probabilities = scores.map(s => s.probability);
    const mean = probabilities.reduce((a, b) => a + b, 0) / probabilities.length;
    const variance = probabilities.reduce((sum, p) => sum + Math.pow(p - mean, 2), 0) / probabilities.length;
    const stdDev = Math.sqrt(variance);
    const consistency = stdDev > 0 ? Math.min(100, (stdDev / mean) * 100) : 0;

    // Transition reliability: how strong are the Markov transitions?
    const transitionStrength = this.digitStats.transitions.reduce((max, row) => {
      const rowMax = Math.max(...row);
      return Math.max(max, rowMax);
    }, 0);
    const transitionReliability = Math.min(100, (transitionStrength / digits.length) * 200);

    // Combine confidence factors
    const confidence = (
      (topScore * 0.4) +
      (scoreGap * 0.3) +
      (consistency * 0.15) +
      (transitionReliability * 0.15)
    );

    return Math.min(100, Math.max(0, confidence));
  }

  // Multi-timeframe analysis
  analyzeMultiTimeframe(digits) {
    if (!digits || digits.length < 20) return null;

    const results = {
      shortTerm: null,  // Last 20 digits
      mediumTerm: null, // Last 50 digits
      longTerm: null    // All digits
    };

    if (digits.length >= 20) {
      results.shortTerm = this.analyzeSequence(digits.slice(-20));
    }
    if (digits.length >= 50) {
      results.mediumTerm = this.analyzeSequence(digits.slice(-50));
    }
    if (digits.length >= 10) {
      results.longTerm = this.analyzeSequence(digits);
    }

    // Combine multi-timeframe predictions
    if (results.shortTerm && results.mediumTerm && results.longTerm) {
      return this.combineTimeframes(results);
    }

    return results.shortTerm || results.mediumTerm || results.longTerm;
  }

  // Combine predictions from multiple timeframes
  combineTimeframes(results) {
    const combinedScores = new Array(10).fill(0);

    // Weight different timeframes
    const weights = {
      shortTerm: 0.5,   // Most weight on recent patterns
      mediumTerm: 0.3,
      longTerm: 0.2
    };

    [results.shortTerm, results.mediumTerm, results.longTerm].forEach((result, idx) => {
      if (!result || !result.digits) return;
      const weight = idx === 0 ? weights.shortTerm : idx === 1 ? weights.mediumTerm : weights.longTerm;
      
      result.digits.forEach(({ digit, probability }) => {
        combinedScores[digit] += probability * weight;
      });
    });

    // Convert to probability format
    const maxScore = Math.max(...combinedScores);
    const digits = combinedScores.map((score, digit) => ({
      digit,
      probability: maxScore > 0 ? (score / maxScore) * 100 : 10,
      combinedScore: score
    }));

    digits.sort((a, b) => b.probability - a.probability);

    return {
      digits,
      top3: digits.slice(0, 3),
      bottom3: digits.slice(-3),
      confidence: this.calculateMultiTimeframeConfidence(results),
      timeframes: results
    };
  }

  calculateMultiTimeframeConfidence(results) {
    const confidences = [];
    if (results.shortTerm?.confidence) confidences.push(results.shortTerm.confidence);
    if (results.mediumTerm?.confidence) confidences.push(results.mediumTerm.confidence);
    if (results.longTerm?.confidence) confidences.push(results.longTerm.confidence);

    if (confidences.length === 0) return 0;

    // Higher confidence if timeframes agree
    const agreement = confidences.every(c => Math.abs(c - confidences[0]) < 20) ? 1.2 : 1.0;
    const avgConfidence = confidences.reduce((a, b) => a + b, 0) / confidences.length;

    return Math.min(100, avgConfidence * agreement);
  }
}

// Main worker message handler
const analyzer = new DigitsAnalyzer();

self.onmessage = function(e) {
  const { type, data } = e.data;

  try {
    switch (type) {
      case 'ANALYZE_DIGITS':
        {
          const { digits, options = {} } = data;
          const useMultiTimeframe = options.multiTimeframe !== false;
          
          let result;
          if (useMultiTimeframe && digits.length >= 20) {
            result = analyzer.analyzeMultiTimeframe(digits);
          } else {
            result = analyzer.analyzeSequence(digits);
          }

          // Apply barrier adjustments if provided
          if (options.barrier !== null && options.barrier !== undefined && options.tradeDirection) {
            result = applyBarrierAdjustments(result, options.barrier, options.tradeDirection);
          }

          self.postMessage({
            type: 'ANALYSIS_RESULT',
            result,
            timestamp: Date.now()
          });
        }
        break;

      case 'ANALYZE_PATTERNS':
        {
          const { digits, patternLength = 3 } = data;
          const patterns = analyzePatterns(digits, patternLength);
          
          self.postMessage({
            type: 'PATTERNS_RESULT',
            patterns,
            timestamp: Date.now()
          });
        }
        break;

      default:
        self.postMessage({
          type: 'ERROR',
          error: `Unknown message type: ${type}`
        });
    }
  } catch (error) {
    self.postMessage({
      type: 'ERROR',
      error: error.message,
      stack: error.stack
    });
  }
};

// Apply barrier-based adjustments for CALL/PUT
function applyBarrierAdjustments(result, barrier, tradeDirection) {
  if (!result || !result.digits) return result;

  const safetyRange = 1;
  const adjustedDigits = result.digits.map(({ digit, probability, ...rest }) => {
    let adjustedProb = probability;

    if (tradeDirection === 'CALL') {
      // CALL favors digits above barrier
      if (digit > barrier + safetyRange) {
        adjustedProb *= 1.25; // Boost well above barrier
      } else if (digit <= barrier + safetyRange && digit >= barrier - safetyRange) {
        adjustedProb *= 0.6; // Penalize near barrier
      }
    } else if (tradeDirection === 'PUT') {
      // PUT favors digits below barrier
      if (digit < barrier - safetyRange) {
        adjustedProb *= 1.25; // Boost well below barrier
      } else if (digit <= barrier + safetyRange && digit >= barrier - safetyRange) {
        adjustedProb *= 0.6; // Penalize near barrier
      }
    }

    return {
      digit,
      probability: Math.max(0, Math.min(100, adjustedProb)),
      ...rest
    };
  });

  // Re-sort after adjustments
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

// Pattern analysis for sequence recognition
function analyzePatterns(digits, patternLength) {
  if (!digits || digits.length < patternLength) return [];

  const patterns = new Map();
  
  // Extract all patterns of given length
  for (let i = 0; i <= digits.length - patternLength; i++) {
    const pattern = digits.slice(i, i + patternLength).join('-');
    if (!patterns.has(pattern)) {
      patterns.set(pattern, {
        pattern,
        count: 0,
        positions: [],
        nextDigits: []
      });
    }
    
    const patternData = patterns.get(pattern);
    patternData.count++;
    patternData.positions.push(i);
    
    // Track what digit comes after this pattern
    if (i + patternLength < digits.length) {
      patternData.nextDigits.push(digits[i + patternLength]);
    }
  }

  // Calculate pattern probabilities
  const patternArray = Array.from(patterns.entries()).map(([pattern, data]) => {
    const nextDigitFreqs = new Array(10).fill(0);
    data.nextDigits.forEach(digit => {
      if (digit >= 0 && digit <= 9) nextDigitFreqs[digit]++;
    });

    const totalNext = data.nextDigits.length;
    const probabilities = nextDigitFreqs.map(count => 
      totalNext > 0 ? (count / totalNext) * 100 : 0
    );

    return {
      pattern,
      count: data.count,
      frequency: (data.count / (digits.length - patternLength + 1)) * 100,
      nextDigitProbabilities: probabilities,
      positions: data.positions
    };
  });

  // Sort by frequency
  patternArray.sort((a, b) => b.frequency - a.frequency);

  return patternArray;
}
