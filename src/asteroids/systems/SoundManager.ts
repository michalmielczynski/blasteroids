export class SoundManager {
  private audioContext: AudioContext;
  private masterGain: GainNode;
  private musicGain: GainNode;
  private sfxGain: GainNode;
  private pannerNode: StereoPannerNode | null = null;
  private sounds: Map<string, AudioBuffer> = new Map();
  private activeSources: Set<AudioBufferSourceNode | OscillatorNode> = new Set();
  private backgroundMusic: HTMLAudioElement | null = null;
  private backgroundMusicSource: MediaElementAudioSourceNode | null = null;
  private activeTimeouts: Set<number> = new Set();

  // Dynamic music intensity tracking
  private currentDangerLevel: number = 0;
  private targetDangerLevel: number = 0;
  private musicIntensityLerpSpeed: number = 2.5;
  private lastMusicVolumeUpdate: number = 0;

  constructor() {
    this.audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();

    // Create master gain
    this.masterGain = this.audioContext.createGain();
    this.masterGain.connect(this.audioContext.destination);
    this.masterGain.gain.value = 0.4; // Master volume

    // Create separate gain nodes for music and SFX
    this.musicGain = this.audioContext.createGain();
    this.musicGain.connect(this.masterGain);
    this.musicGain.gain.value = 0.55; // Lower music volume

    this.sfxGain = this.audioContext.createGain();
    this.sfxGain.gain.value = 0.8; // Higher SFX volume

    // Create stereo panner for spatial SFX positioning
    this.pannerNode = this.audioContext.createStereoPanner();
    this.sfxGain.connect(this.pannerNode);
    this.pannerNode.connect(this.masterGain);
  }

  // Helper to track setTimeout for cleanup
  private trackedSetTimeout(callback: () => void, delay: number): number {
    const timerId = setTimeout(() => {
      this.activeTimeouts.delete(timerId as any)
      callback()
    }, delay)
    this.activeTimeouts.add(timerId as any)
    return timerId as any
  }

  public destroy(): void {
    // Clear all active timeouts
    this.activeTimeouts.forEach(timerId => clearTimeout(timerId))
    this.activeTimeouts.clear()

    // Stop all active sources
    this.stopAll()

    // Close audio context
    if (this.audioContext.state !== 'closed') {
      this.audioContext.close().catch(() => {
        // Ignore errors when closing
      })
    }
  }

  // Create white noise buffer for explosions
  private createNoiseBuffer(duration: number): AudioBuffer {
    const sampleRate = this.audioContext.sampleRate;
    const bufferSize = sampleRate * duration;
    const buffer = this.audioContext.createBuffer(1, bufferSize, sampleRate);
    const data = buffer.getChannelData(0);

    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    return buffer;
  }

  // Create brown noise buffer for thrust sound
  // Brown noise has more bass/low-frequency content than white noise
  private createBrownNoiseBuffer(duration: number): AudioBuffer {
    const sampleRate = this.audioContext.sampleRate;
    const bufferSize = sampleRate * duration;
    const buffer = this.audioContext.createBuffer(1, bufferSize, sampleRate);
    const data = buffer.getChannelData(0);

    let lastOut = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      // Brown noise: integrate white noise (low-pass filter)
      const brown = (lastOut + (0.02 * white)) / 1.02;
      data[i] = brown * 3.5; // Amplify since brown noise is quieter
      lastOut = brown;
    }

    return buffer;
  }

  // Play shooting sound with pitch variation and volume proportional to powerups
  public playShoot(powerupConfig?: {
    hasRapidFire?: boolean
    hasSpreadShot?: boolean
    hasLongRange?: boolean
    spreadCount?: number
  }): void {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }

    // If spread shot is active, play watery sound instead
    if (powerupConfig?.hasSpreadShot) {
      this.playSpreadShot(powerupConfig);
      return;
    }

    const now = this.audioContext.currentTime;

    // Main laser sound - two oscillators for richness
    const osc1 = this.audioContext.createOscillator();
    const osc2 = this.audioContext.createOscillator();
    const gainNode = this.audioContext.createGain();
    const filter = this.audioContext.createBiquadFilter();

    // Configure oscillators
    osc1.type = 'square';
    osc2.type = 'sawtooth';

    // Add slight pitch variation for each shot
    const basePitch = 600 + Math.random() * 200;
    osc1.frequency.setValueAtTime(basePitch, now);
    osc2.frequency.setValueAtTime(basePitch * 1.5, now);

    // Pitch sweep downward (laser effect)
    osc1.frequency.exponentialRampToValueAtTime(basePitch * 0.5, now + 0.08);
    osc2.frequency.exponentialRampToValueAtTime(basePitch * 0.75, now + 0.08);

    // High-pass filter for crisp sound
    filter.type = 'highpass';
    filter.frequency.value = 400;
    filter.Q.value = 1;

    // Connect audio graph
    osc1.connect(gainNode);
    osc2.connect(gainNode);
    gainNode.connect(filter);
    filter.connect(this.sfxGain);

    // Calculate volume based on active powerups
    let volume = 0.04 // Base volume (much quieter than 0.15)

    // Rapid fire: shoot more frequently, so make each shot quieter
    if (powerupConfig?.hasRapidFire) {
      volume *= 0.5 // 50% volume for rapid fire
    }

    // Long range: slightly louder and deeper for more powerful feel
    if (powerupConfig?.hasLongRange) {
      volume *= 1.3 // 30% louder for long range
    }

    // Envelope (quick attack, fast decay)
    gainNode.gain.setValueAtTime(0, now);
    gainNode.gain.linearRampToValueAtTime(volume, now + 0.005);
    gainNode.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

    // Play sound
    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.08);
    osc2.stop(now + 0.08);

    this.activeSources.add(osc1);
    this.activeSources.add(osc2);

    // Cleanup
    this.trackedSetTimeout(() => {
      this.activeSources.delete(osc1);
      this.activeSources.delete(osc2);
    }, 100);
  }

  // Play powerful spread gun sound - deep, heavy weapon blast
  private playSpreadShot(powerupConfig?: {
    hasRapidFire?: boolean
    hasSpreadShot?: boolean
    hasLongRange?: boolean
    spreadCount?: number
  }): void {
    const now = this.audioContext.currentTime;
    const duration = 0.15;

    // Deep bass punch for powerful impact
    const bassOsc = this.audioContext.createOscillator();
    const bassGain = this.audioContext.createGain();

    bassOsc.type = 'sine';
    bassOsc.frequency.setValueAtTime(80, now); // Deep bass
    bassOsc.frequency.exponentialRampToValueAtTime(40, now + duration); // Drop down

    // Heavy mid-range layer for body
    const midOsc = this.audioContext.createOscillator();
    const midGain = this.audioContext.createGain();

    midOsc.type = 'sawtooth'; // Harsh, powerful tone
    midOsc.frequency.setValueAtTime(240, now);
    midOsc.frequency.exponentialRampToValueAtTime(120, now + duration);

    // Add filtered noise for blast character
    const noiseBuffer = this.createNoiseBuffer(duration);
    const noiseSource = this.audioContext.createBufferSource();
    noiseSource.buffer = noiseBuffer;

    // Low-pass filter for deep, booming blast
    const blastFilter = this.audioContext.createBiquadFilter();
    blastFilter.type = 'lowpass';
    blastFilter.frequency.setValueAtTime(1200, now); // Start with some high frequencies
    blastFilter.frequency.exponentialRampToValueAtTime(300, now + duration); // Sweep down to deep rumble
    blastFilter.Q.value = 2; // Resonant for more character

    const noiseGain = this.audioContext.createGain();

    // High-frequency crack for initial impact
    const crackOsc = this.audioContext.createOscillator();
    const crackGain = this.audioContext.createGain();

    crackOsc.type = 'square';
    crackOsc.frequency.setValueAtTime(800 + Math.random() * 400, now);
    crackOsc.frequency.exponentialRampToValueAtTime(200, now + 0.04); // Quick drop

    // Calculate volume based on active powerups
    let volume = 0.12; // Much higher base volume for powerful feel

    // Rapid fire: shoot more frequently, so make each shot slightly quieter
    if (powerupConfig?.hasRapidFire) {
      volume *= 0.75; // Minimal reduction
    }

    // Scale by bullet count - but keep it loud
    const bulletCount = powerupConfig?.spreadCount || 3;
    volume *= 1.0 / Math.sqrt(bulletCount); // Minimal penalty for multiple bullets

    // Long range: louder
    if (powerupConfig?.hasLongRange) {
      volume *= 1.3;
    }

    // Bass envelope - strong punch
    bassGain.gain.setValueAtTime(0, now);
    bassGain.gain.linearRampToValueAtTime(volume * 1.8, now + 0.005); // Strong bass punch
    bassGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    // Mid-range envelope - sustained body
    midGain.gain.setValueAtTime(0, now);
    midGain.gain.linearRampToValueAtTime(volume * 1.2, now + 0.008);
    midGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    // Noise envelope - blast character
    noiseGain.gain.setValueAtTime(0, now);
    noiseGain.gain.linearRampToValueAtTime(volume * 1.5, now + 0.003); // Sharp attack
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + duration * 0.7);

    // Crack envelope - very short, sharp attack
    crackGain.gain.setValueAtTime(volume * 0.8, now);
    crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);

    // Connect audio graph
    bassOsc.connect(bassGain);
    bassGain.connect(this.sfxGain);

    midOsc.connect(midGain);
    midGain.connect(this.sfxGain);

    noiseSource.connect(blastFilter);
    blastFilter.connect(noiseGain);
    noiseGain.connect(this.sfxGain);

    crackOsc.connect(crackGain);
    crackGain.connect(this.sfxGain);

    // Start all sources
    bassOsc.start(now);
    bassOsc.stop(now + duration);
    midOsc.start(now);
    midOsc.stop(now + duration);
    noiseSource.start(now);
    noiseSource.stop(now + duration);
    crackOsc.start(now);
    crackOsc.stop(now + 0.04);

    this.activeSources.add(bassOsc);
    this.activeSources.add(midOsc);
    this.activeSources.add(noiseSource);
    this.activeSources.add(crackOsc);

    // Cleanup
    this.trackedSetTimeout(() => {
      this.activeSources.delete(bassOsc);
      this.activeSources.delete(midOsc);
      this.activeSources.delete(noiseSource);
      this.activeSources.delete(crackOsc);
    }, duration * 1000 + 50);
  }

  // Deadly torpedo launch — buzzing hum, no pitch sweep (not water-drop)
  public playBombBoom(): void {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }

    const now = this.audioContext.currentTime;
    const duration = 0.45;

    // Constant sawtooth + lowpass — buzz, not boop
    const osc1 = this.audioContext.createOscillator();
    const filter = this.audioContext.createBiquadFilter();
    const gainNode = this.audioContext.createGain();

    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(120, now); // Constant — slightly lower than freeze

    filter.type = 'lowpass';
    filter.frequency.value = 300;
    filter.Q.value = 2.5;

    // LFO on gain for pulsing buzz
    const lfo = this.audioContext.createOscillator();
    const lfoGain = this.audioContext.createGain();
    lfo.type = 'sine';
    lfo.frequency.value = 6; // Slightly slower pulse — darker feel
    lfoGain.gain.value = 0.12;
    lfo.connect(lfoGain);
    lfoGain.connect(gainNode.gain);

    gainNode.gain.setValueAtTime(0.3, now);
    gainNode.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc1.connect(filter);
    filter.connect(gainNode);
    gainNode.connect(this.sfxGain);

    osc1.start(now);
    lfo.start(now);
    osc1.stop(now + duration);
    lfo.stop(now + duration);

    this.activeSources.add(osc1);
    this.activeSources.add(lfo);

    this.trackedSetTimeout(() => {
      this.activeSources.delete(osc1);
      this.activeSources.delete(lfo);
    }, duration * 1000 + 50);
  }

  // Torpedo launch buzz — parameterized per type (based on playBombBoom)
  public playTorpedo(type: 'deadly' | 'fireFreeze' | 'thrustFreeze'): void {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }

    const now = this.audioContext.currentTime;
    const duration = 0.45;

    // Per-type parameters — subtle variants of the same buzz
    let oscFreq: number, filterFreq: number, lfoFreq: number, lfoDepth: number
    switch (type) {
      case 'deadly':        // Dark, steady buzz — baseline
        oscFreq = 120; filterFreq = 300; lfoFreq = 6; lfoDepth = 0.12
        break
      case 'fireFreeze':    // Brighter, faster pulse — icy crackle feel
        oscFreq = 145; filterFreq = 400; lfoFreq = 9; lfoDepth = 0.18
        break
      case 'thrustFreeze':  // Slower wobble — motor-stutter feel
        oscFreq = 130; filterFreq = 340; lfoFreq = 4; lfoDepth = 0.2
        break
    }

    const osc1 = this.audioContext.createOscillator();
    const filter = this.audioContext.createBiquadFilter();
    const gainNode = this.audioContext.createGain();

    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(oscFreq, now);

    filter.type = 'lowpass';
    filter.frequency.value = filterFreq;
    filter.Q.value = 2.5;

    const lfo = this.audioContext.createOscillator();
    const lfoGain = this.audioContext.createGain();
    lfo.type = 'sine';
    lfo.frequency.value = lfoFreq;
    lfoGain.gain.value = lfoDepth;
    lfo.connect(lfoGain);
    lfoGain.connect(gainNode.gain);

    gainNode.gain.setValueAtTime(0.3, now);
    gainNode.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc1.connect(filter);
    filter.connect(gainNode);
    gainNode.connect(this.sfxGain);

    osc1.start(now);
    lfo.start(now);
    osc1.stop(now + duration);
    lfo.stop(now + duration);

    this.activeSources.add(osc1);
    this.activeSources.add(lfo);

    this.trackedSetTimeout(() => {
      this.activeSources.delete(osc1);
      this.activeSources.delete(lfo);
    }, duration * 1000 + 50);
  }

  // Play rich explosion sound with white noise and sub-bass
  // Size parameter scales the sound: larger asteroids = deeper "DUMM", smaller = higher pitched
  public playExplosion(size?: 'xlarge' | 'large' | 'medium' | 'small' | 'tiny'): void {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }

    const now = this.audioContext.currentTime;

    // Scale parameters based on asteroid size
    // All volumes reduced by 50-60% for more muted explosions
    let duration = 0.8;
    let subFreqStart = 60;
    let subFreqEnd = 20;
    let crackFreqStart = 200;
    let crackFreqEnd = 50;
    let noiseGainStart = 0.35; // Was 0.8 - much quieter
    let subGainStart = 0.25;   // Was 0.6 - softer bass
    let crackGainStart = 0.08; // Was 0.15 - even more muted crack
    let lowPassStart = 8000;
    let lowPassEnd = 100;

    // Adjust parameters based on size
    // Larger rocks: deeper, longer, more pronounced "DUMM"
    // Smaller rocks: higher, shorter, less dramatic
    switch (size) {
      case 'xlarge':
        duration = 1.2; // Longer decay
        subFreqStart = 45; // Very deep bass
        subFreqEnd = 15;
        crackFreqStart = 150; // Lower crack
        crackFreqEnd = 35;
        noiseGainStart = 1.0; // Louder
        subGainStart = 0.8; // More pronounced bass
        crackGainStart = 0.25; // More muted crack for xlarge
        lowPassStart = 6000; // Less high-frequency content
        lowPassEnd = 80;
        break;
      case 'large':
        duration = 1.0;
        subFreqStart = 55;
        subFreqEnd = 18;
        crackFreqStart = 180;
        crackFreqEnd = 45;
        noiseGainStart = 0.9;
        subGainStart = 0.7;
        crackGainStart = 0.22; // More muted crack for large
        lowPassStart = 7000;
        lowPassEnd = 90;
        break;
      case 'medium':
        // Default values (as before)
        break;
      case 'small':
        duration = 0.6; // Shorter
        subFreqStart = 80; // Higher bass
        subFreqEnd = 30;
        crackFreqStart = 280; // Higher crack
        crackFreqEnd = 80;
        noiseGainStart = 0.6; // Quieter
        subGainStart = 0.4; // Less bass
        crackGainStart = 0.15; // More muted crack for small
        lowPassStart = 10000; // More high-frequency content
        lowPassEnd = 150;
        break;
      case 'tiny':
        duration = 0.4; // Very short
        subFreqStart = 120; // Even higher bass (less "oomph")
        subFreqEnd = 50;
        crackFreqStart = 400; // High pitched crack
        crackFreqEnd = 120;
        noiseGainStart = 0.5; // Quiet
        subGainStart = 0.3; // Minimal bass
        crackGainStart = 0.12; // More muted crack for tiny
        lowPassStart = 12000; // Bright, crispy
        lowPassEnd = 200;
        break;
    }

    // Create white noise source
    const noiseBuffer = this.createNoiseBuffer(duration);
    const noiseSource = this.audioContext.createBufferSource();
    noiseSource.buffer = noiseBuffer;

    // Create filters for shaping the noise
    const lowPassFilter = this.audioContext.createBiquadFilter();
    lowPassFilter.type = 'lowpass';
    lowPassFilter.frequency.setValueAtTime(lowPassStart, now);
    lowPassFilter.frequency.exponentialRampToValueAtTime(lowPassEnd, now + duration);
    lowPassFilter.Q.value = 1;

    // Noise gain envelope
    const noiseGain = this.audioContext.createGain();
    noiseGain.gain.setValueAtTime(noiseGainStart, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    // Connect noise path
    noiseSource.connect(lowPassFilter);
    lowPassFilter.connect(noiseGain);
    noiseGain.connect(this.sfxGain);

    // Add sub-bass rumble for impact
    const subOsc = this.audioContext.createOscillator();
    const subGain = this.audioContext.createGain();

    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(subFreqStart, now);
    subOsc.frequency.exponentialRampToValueAtTime(subFreqEnd, now + duration * 0.6);

    subGain.gain.setValueAtTime(subGainStart, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + duration * 0.6);

    subOsc.connect(subGain);
    subGain.connect(this.sfxGain);

    // Add mid-range crack for initial impact (muffled with low-pass filter)
    const crackOsc = this.audioContext.createOscillator();
    const crackGain = this.audioContext.createGain();
    const crackFilter = this.audioContext.createBiquadFilter();

    crackOsc.type = 'sawtooth';
    crackOsc.frequency.setValueAtTime(crackFreqStart, now);
    crackOsc.frequency.exponentialRampToValueAtTime(crackFreqEnd, now + 0.1);

    // Low-pass filter to muffle the crack sound (removes harsh high frequencies)
    crackFilter.type = 'lowpass';
    crackFilter.frequency.setValueAtTime(800, now); // Cut off high frequencies
    crackFilter.Q.value = 0.5; // Gentle slope

    crackGain.gain.setValueAtTime(crackGainStart, now);
    crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

    crackOsc.connect(crackFilter);
    crackFilter.connect(crackGain);
    crackGain.connect(this.sfxGain);

    // Start all sources
    noiseSource.start(now);
    noiseSource.stop(now + duration);
    subOsc.start(now);
    subOsc.stop(now + duration);
    crackOsc.start(now);
    crackOsc.stop(now + 0.15);

    this.activeSources.add(noiseSource);
    this.activeSources.add(subOsc);
    this.activeSources.add(crackOsc);

    // Cleanup
    this.trackedSetTimeout(() => {
      this.activeSources.delete(noiseSource);
      this.activeSources.delete(subOsc);
      this.activeSources.delete(crackOsc);
    }, duration * 1000 + 100);
  }

  // Play subtle thrust sound with brown noise
  public playThrust(): void {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }

    const now = this.audioContext.currentTime;
    const duration = 0.15;

    // Create brown noise for deep, subtle rumble
    const brownNoiseBuffer = this.createBrownNoiseBuffer(duration);
    const noiseSource = this.audioContext.createBufferSource();
    noiseSource.buffer = brownNoiseBuffer;

    // Low-pass filter to emphasize bass rumble
    const filter = this.audioContext.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 200; // Keep only low frequencies
    filter.Q.value = 0.5; // Gentle slope

    // Add subtle frequency variation for organic feel
    filter.frequency.setValueAtTime(180 + Math.random() * 40, now);

    const noiseGain = this.audioContext.createGain();
    noiseGain.gain.setValueAtTime(0, now);
    noiseGain.gain.linearRampToValueAtTime(0.03, now + 0.02); // Very quiet
    noiseGain.gain.linearRampToValueAtTime(0.02, now + duration * 0.6);
    noiseGain.gain.linearRampToValueAtTime(0, now + duration);

    noiseSource.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(this.sfxGain);

    noiseSource.start(now);
    noiseSource.stop(now + duration);

    this.activeSources.add(noiseSource);

    this.trackedSetTimeout(() => {
      this.activeSources.delete(noiseSource);
    }, duration * 1000 + 50);
  }

  // Play sweet "ding" sound when power-up appears
  // Each power-up type has a unique frequency/character
  public playPowerUpAppear(powerUpType?: string): void {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }

    const now = this.audioContext.currentTime;
    const duration = 0.6;

    // Crystal-clear bell tone (two notes for richness)
    const osc1 = this.audioContext.createOscillator();
    const osc2 = this.audioContext.createOscillator();
    const gainNode = this.audioContext.createGain();
    const filter = this.audioContext.createBiquadFilter();

    // Pure sine waves for clean bell sound
    osc1.type = 'sine';
    osc2.type = 'sine';

    // Different base frequencies for different power-up types
    let baseFreq = 1046.5; // Default C6
    let interval = 1.5; // Perfect fifth by default

    switch (powerUpType) {
      case 'rapid':
        baseFreq = 1174.7; // D6 - energetic, fast
        interval = 1.5;
        break;
      case 'spread':
        baseFreq = 987.8; // B5 - wide, expansive
        interval = 1.6; // Slightly wider interval
        break;
      case 'longRange':
        baseFreq = 880.0; // A5 - deeper, sustained
        interval = 1.5;
        break;
      case 'shield':
        baseFreq = 783.99; // G5 - protective, solid
        interval = 1.33; // Perfect fourth (more grounded)
        break;
      case 'bomb':
        baseFreq = 659.25; // E5 - powerful, lower
        interval = 1.4;
        break;
      case 'life':
        baseFreq = 1318.5; // E6 - bright, hopeful
        interval = 1.5;
        break;
      case 'scoreMultiplier':
        baseFreq = 1396.9; // F6 - rewarding, bright
        interval = 1.6;
        break;
      case 'rotatingWeapon':
        baseFreq = 1046.5; // C6 - balanced
        interval = 1.5;
        break;
      case 'homingMissiles':
        baseFreq = 932.33; // A#5 - aggressive
        interval = 1.5;
        break;
      case 'blackhole':
        baseFreq = 698.46; // F5 - mysterious, deep
        interval = 1.414; // Tritone (devil's interval)
        break;
      default:
        baseFreq = 1046.5; // C6 - default
        interval = 1.5;
    }

    osc1.frequency.setValueAtTime(baseFreq, now);
    osc2.frequency.setValueAtTime(baseFreq * interval, now);

    // High-pass filter for brightness
    filter.type = 'highpass';
    filter.frequency.value = 800;
    filter.Q.value = 1;

    // Quick attack, gentle decay (classic bell envelope)
    gainNode.gain.setValueAtTime(0, now);
    gainNode.gain.linearRampToValueAtTime(0.25, now + 0.01); // Instant attack
    gainNode.gain.exponentialRampToValueAtTime(0.001, now + duration); // Long decay

    osc1.connect(gainNode);
    osc2.connect(gainNode);
    gainNode.connect(filter);
    filter.connect(this.sfxGain);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + duration);
    osc2.stop(now + duration);

    // Add subtle shimmer overtone
    const shimmerOsc = this.audioContext.createOscillator();
    const shimmerGain = this.audioContext.createGain();

    shimmerOsc.type = 'sine';
    shimmerOsc.frequency.value = baseFreq * 3; // Octave + fifth above

    shimmerGain.gain.setValueAtTime(0, now + 0.05);
    shimmerGain.gain.linearRampToValueAtTime(0.08, now + 0.08);
    shimmerGain.gain.exponentialRampToValueAtTime(0.001, now + duration * 0.7);

    shimmerOsc.connect(shimmerGain);
    shimmerGain.connect(filter);

    shimmerOsc.start(now + 0.05);
    shimmerOsc.stop(now + duration);

    this.activeSources.add(osc1);
    this.activeSources.add(osc2);
    this.activeSources.add(shimmerOsc);

    // Cleanup
    this.trackedSetTimeout(() => {
      this.activeSources.delete(osc1);
      this.activeSources.delete(osc2);
      this.activeSources.delete(shimmerOsc);
    }, duration * 1000 + 50);
  }

  // Play magical power-up sound with ascending harmonics
  public playPowerUp(): void {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }

    const now = this.audioContext.currentTime;
    const baseFreq = 400;
    const duration = 0.5;

    // Create multiple harmonic oscillators for richness
    for (let i = 0; i < 4; i++) {
      const osc = this.audioContext.createOscillator();
      const gainNode = this.audioContext.createGain();
      const filter = this.audioContext.createBiquadFilter();

      osc.type = 'sine';
      const harmonic = i + 1;
      const startFreq = baseFreq * harmonic;
      const endFreq = startFreq * 2.5;

      osc.frequency.setValueAtTime(startFreq, now);
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration);

      // Low-pass filter for smooth sound
      filter.type = 'lowpass';
      filter.frequency.value = 3000;
      filter.Q.value = 1;

      // Stagger the envelope for cascading effect
      const delay = i * 0.05;
      const noteDuration = duration - delay;

      gainNode.gain.setValueAtTime(0, now + delay);
      gainNode.gain.linearRampToValueAtTime(0.12 / (harmonic * 0.5), now + delay + 0.01);
      gainNode.gain.exponentialRampToValueAtTime(0.001, now + delay + noteDuration);

      osc.connect(filter);
      filter.connect(gainNode);
      gainNode.connect(this.sfxGain);

      osc.start(now + delay);
      osc.stop(now + delay + noteDuration);

      this.activeSources.add(osc);

      this.trackedSetTimeout(() => {
        this.activeSources.delete(osc);
      }, (delay + noteDuration) * 1000 + 50);
    }

    // Add sparkle with high-frequency modulation
    const sparkleOsc = this.audioContext.createOscillator();
    const sparkleGain = this.audioContext.createGain();
    const modOsc = this.audioContext.createOscillator();
    const modGain = this.audioContext.createGain();

    sparkleOsc.type = 'sine';
    sparkleOsc.frequency.value = 1200;

    modOsc.type = 'sine';
    modOsc.frequency.value = 10; // 10 Hz modulation
    modGain.gain.value = 200; // Modulation depth

    modOsc.connect(modGain);
    modGain.connect(sparkleOsc.frequency);

    sparkleGain.gain.setValueAtTime(0, now);
    sparkleGain.gain.linearRampToValueAtTime(0.08, now + 0.05);
    sparkleGain.gain.linearRampToValueAtTime(0, now + duration);

    sparkleOsc.connect(sparkleGain);
    sparkleGain.connect(this.sfxGain);

    sparkleOsc.start(now);
    modOsc.start(now);
    sparkleOsc.stop(now + duration);
    modOsc.stop(now + duration);

    this.activeSources.add(sparkleOsc);
    this.activeSources.add(modOsc);

    this.trackedSetTimeout(() => {
      this.activeSources.delete(sparkleOsc);
      this.activeSources.delete(modOsc);
    }, duration * 1000 + 50);
  }

  // Play damage/hit sound with impact
  public playHit(): void {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }

    const now = this.audioContext.currentTime;
    const duration = 0.25;

    // Sharp metallic hit
    const osc1 = this.audioContext.createOscillator();
    const osc2 = this.audioContext.createOscillator();
    const gainNode = this.audioContext.createGain();
    const filter = this.audioContext.createBiquadFilter();

    osc1.type = 'square';
    osc2.type = 'sawtooth';

    osc1.frequency.setValueAtTime(280, now);
    osc2.frequency.setValueAtTime(420, now);

    osc1.frequency.exponentialRampToValueAtTime(80, now + duration);
    osc2.frequency.exponentialRampToValueAtTime(120, now + duration);

    filter.type = 'bandpass';
    filter.frequency.value = 600;
    filter.Q.value = 2;

    gainNode.gain.setValueAtTime(0.4, now);
    gainNode.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc1.connect(gainNode);
    osc2.connect(gainNode);
    gainNode.connect(filter);
    filter.connect(this.sfxGain);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + duration);
    osc2.stop(now + duration);

    this.activeSources.add(osc1);
    this.activeSources.add(osc2);

    this.trackedSetTimeout(() => {
      this.activeSources.delete(osc1);
      this.activeSources.delete(osc2);
    }, duration * 1000 + 50);
  }

  // Play death sound - dramatic descending pitch with noise
  public playDeath(): void {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }

    const now = this.audioContext.currentTime;
    const duration = 1.2;

    // Create dramatic descending tone
    const osc1 = this.audioContext.createOscillator();
    const osc2 = this.audioContext.createOscillator();
    const gainNode = this.audioContext.createGain();
    const filter = this.audioContext.createBiquadFilter();

    osc1.type = 'sawtooth';
    osc2.type = 'square';

    // Start high and sweep down dramatically
    osc1.frequency.setValueAtTime(800, now);
    osc2.frequency.setValueAtTime(1200, now);
    osc1.frequency.exponentialRampToValueAtTime(40, now + duration);
    osc2.frequency.exponentialRampToValueAtTime(60, now + duration);

    // Low-pass filter sweeping down
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2000, now);
    filter.frequency.exponentialRampToValueAtTime(100, now + duration);
    filter.Q.value = 2;

    gainNode.gain.setValueAtTime(0.5, now);
    gainNode.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc1.connect(gainNode);
    osc2.connect(gainNode);
    gainNode.connect(filter);
    filter.connect(this.sfxGain);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + duration);
    osc2.stop(now + duration);

    // Add noise burst for explosion feel
    const noiseBuffer = this.createNoiseBuffer(0.5);
    const noiseSource = this.audioContext.createBufferSource();
    noiseSource.buffer = noiseBuffer;

    const noiseFilter = this.audioContext.createBiquadFilter();
    noiseFilter.type = 'highpass';
    noiseFilter.frequency.value = 1000;

    const noiseGain = this.audioContext.createGain();
    noiseGain.gain.setValueAtTime(0.3, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);

    noiseSource.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(this.sfxGain);

    noiseSource.start(now);
    noiseSource.stop(now + 0.5);

    this.activeSources.add(osc1);
    this.activeSources.add(osc2);
    this.activeSources.add(noiseSource);

    this.trackedSetTimeout(() => {
      this.activeSources.delete(osc1);
      this.activeSources.delete(osc2);
      this.activeSources.delete(noiseSource);
    }, duration * 1000 + 100);
  }

  // Play respawn sound - ascending, hopeful tone
  public playRespawn(): void {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }

    const now = this.audioContext.currentTime;
    const duration = 0.6;

    // Create ascending harmonics for "coming back to life" feeling
    for (let i = 0; i < 3; i++) {
      const osc = this.audioContext.createOscillator();
      const gainNode = this.audioContext.createGain();
      const filter = this.audioContext.createBiquadFilter();

      osc.type = 'sine';
      const delay = i * 0.08;
      const noteDuration = duration - delay;

      // Ascending pitch
      const startFreq = 200 * (i + 1);
      const endFreq = startFreq * 2;

      osc.frequency.setValueAtTime(startFreq, now + delay);
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + delay + noteDuration);

      // Bright filter
      filter.type = 'lowpass';
      filter.frequency.value = 3000;
      filter.Q.value = 1;

      gainNode.gain.setValueAtTime(0, now + delay);
      gainNode.gain.linearRampToValueAtTime(0.15, now + delay + 0.02);
      gainNode.gain.exponentialRampToValueAtTime(0.001, now + delay + noteDuration);

      osc.connect(filter);
      filter.connect(gainNode);
      gainNode.connect(this.sfxGain);

      osc.start(now + delay);
      osc.stop(now + delay + noteDuration);

      this.activeSources.add(osc);

      this.trackedSetTimeout(() => {
        this.activeSources.delete(osc);
      }, (delay + noteDuration) * 1000 + 50);
    }

    // Add shimmer effect
    const shimmerOsc = this.audioContext.createOscillator();
    const shimmerGain = this.audioContext.createGain();

    shimmerOsc.type = 'sine';
    shimmerOsc.frequency.setValueAtTime(1500, now);
    shimmerOsc.frequency.exponentialRampToValueAtTime(2500, now + duration);

    shimmerGain.gain.setValueAtTime(0, now + 0.1);
    shimmerGain.gain.linearRampToValueAtTime(0.1, now + 0.15);
    shimmerGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    shimmerOsc.connect(shimmerGain);
    shimmerGain.connect(this.sfxGain);

    shimmerOsc.start(now);
    shimmerOsc.stop(now + duration);

    this.activeSources.add(shimmerOsc);

    this.trackedSetTimeout(() => {
      this.activeSources.delete(shimmerOsc);
    }, duration * 1000 + 50);
  }

  // Simplified background music (ambient drone)
  public playBackgroundMusic(): void {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }

    // Create ambient drone with slow filter movement
    const osc1 = this.audioContext.createOscillator();
    const osc2 = this.audioContext.createOscillator();
    const filter = this.audioContext.createBiquadFilter();
    const gainNode = this.audioContext.createGain();

    osc1.type = 'sine';
    osc2.type = 'sine';

    // Root note and fifth for consonance
    osc1.frequency.value = 110; // A
    osc2.frequency.value = 165; // E (fifth above)

    filter.type = 'lowpass';
    filter.frequency.value = 800;
    filter.Q.value = 1;

    // Very quiet ambient background
    gainNode.gain.value = 0.03;

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gainNode);
    gainNode.connect(this.musicGain);

    osc1.start();
    osc2.start();

    // Slowly modulate the filter for movement
    const modulateFilter = () => {
      const now = this.audioContext.currentTime;
      const targetFreq = 400 + Math.random() * 800;
      filter.frequency.linearRampToValueAtTime(targetFreq, now + 4);
      this.trackedSetTimeout(modulateFilter, 4000);
    };

    modulateFilter();
  }

  // Set master volume (0.0 to 1.0)
  public setVolume(volume: number): void {
    this.masterGain.gain.value = volume;
  }

  // Set music volume separately
  public setMusicVolume(volume: number): void {
    this.musicGain.gain.value = volume;
  }

  // Set SFX volume separately
  public setSFXVolume(volume: number): void {
    this.sfxGain.gain.value = volume;
  }

  // Play missile launch sound - powerful whoosh with ignition
  public playMissileLaunch(): void {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }

    const now = this.audioContext.currentTime;
    const duration = 0.8;

    // Ignition blast - sharp attack with low frequency punch
    const ignitionOsc = this.audioContext.createOscillator();
    const ignitionGain = this.audioContext.createGain();

    ignitionOsc.type = 'sawtooth';
    ignitionOsc.frequency.setValueAtTime(180, now);
    ignitionOsc.frequency.exponentialRampToValueAtTime(60, now + 0.15);

    ignitionGain.gain.setValueAtTime(0.5, now);
    ignitionGain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

    ignitionOsc.connect(ignitionGain);
    ignitionGain.connect(this.sfxGain);

    ignitionOsc.start(now);
    ignitionOsc.stop(now + 0.15);

    // Whoosh - rising pitch with filtered noise
    const noiseBuffer = this.createNoiseBuffer(duration);
    const noiseSource = this.audioContext.createBufferSource();
    noiseSource.buffer = noiseBuffer;

    // High-pass filter for "air rushing" sound
    const whooshFilter = this.audioContext.createBiquadFilter();
    whooshFilter.type = 'highpass';
    whooshFilter.frequency.setValueAtTime(800, now);
    whooshFilter.frequency.exponentialRampToValueAtTime(3000, now + duration);
    whooshFilter.Q.value = 2;

    const whooshGain = this.audioContext.createGain();
    whooshGain.gain.setValueAtTime(0, now);
    whooshGain.gain.linearRampToValueAtTime(0.3, now + 0.05);
    whooshGain.gain.linearRampToValueAtTime(0.15, now + duration * 0.5);
    whooshGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    noiseSource.connect(whooshFilter);
    whooshFilter.connect(whooshGain);
    whooshGain.connect(this.sfxGain);

    noiseSource.start(now);
    noiseSource.stop(now + duration);

    // Rocket engine - sustained low rumble
    const engineOsc = this.audioContext.createOscillator();
    const engineGain = this.audioContext.createGain();
    const engineFilter = this.audioContext.createBiquadFilter();

    engineOsc.type = 'sawtooth';
    engineOsc.frequency.setValueAtTime(120, now + 0.05);
    engineOsc.frequency.linearRampToValueAtTime(200, now + duration);

    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 400;
    engineFilter.Q.value = 3;

    engineGain.gain.setValueAtTime(0, now + 0.05);
    engineGain.gain.linearRampToValueAtTime(0.25, now + 0.15);
    engineGain.gain.linearRampToValueAtTime(0.15, now + duration * 0.7);
    engineGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    engineOsc.connect(engineFilter);
    engineFilter.connect(engineGain);
    engineGain.connect(this.sfxGain);

    engineOsc.start(now + 0.05);
    engineOsc.stop(now + duration);

    // High-pitched whistle for dramatic effect
    const whistleOsc = this.audioContext.createOscillator();
    const whistleGain = this.audioContext.createGain();

    whistleOsc.type = 'sine';
    whistleOsc.frequency.setValueAtTime(1200, now + 0.1);
    whistleOsc.frequency.linearRampToValueAtTime(1800, now + duration);

    whistleGain.gain.setValueAtTime(0, now + 0.1);
    whistleGain.gain.linearRampToValueAtTime(0.08, now + 0.2);
    whistleGain.gain.linearRampToValueAtTime(0.05, now + duration * 0.6);
    whistleGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    whistleOsc.connect(whistleGain);
    whistleGain.connect(this.sfxGain);

    whistleOsc.start(now + 0.1);
    whistleOsc.stop(now + duration);

    this.activeSources.add(ignitionOsc);
    this.activeSources.add(noiseSource);
    this.activeSources.add(engineOsc);
    this.activeSources.add(whistleOsc);

    // Cleanup
    this.trackedSetTimeout(() => {
      this.activeSources.delete(ignitionOsc);
      this.activeSources.delete(noiseSource);
      this.activeSources.delete(engineOsc);
      this.activeSources.delete(whistleOsc);
    }, duration * 1000 + 100);
  }

  // Play subtle swarm warning sound - similar to alien buzz but slightly different
  public playSwarmSound(): void {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }

    const now = this.audioContext.currentTime;
    const duration = 0.6; // Short, like alien buzz

    // Create buzzing oscillator - slightly higher pitched than single alien
    const carrier = this.audioContext.createOscillator();
    const carrierGain = this.audioContext.createGain();

    carrier.type = 'sawtooth';
    carrier.frequency.value = 280; // Slightly higher than alien buzz (220)

    // Create LFO for buzzing effect
    const lfo = this.audioContext.createOscillator();
    const lfoGain = this.audioContext.createGain();

    lfo.type = 'sine';
    lfo.frequency.value = 9.5; // Slightly faster wobble than alien (8.5)
    lfoGain.gain.value = 50; // Bit more modulation than alien (40)

    lfo.connect(lfoGain);
    lfoGain.connect(carrier.frequency);

    // Volume envelope - quick and subtle
    carrierGain.gain.setValueAtTime(0, now);
    carrierGain.gain.linearRampToValueAtTime(0.2, now + 0.08); // Quieter than alien (0.3)
    carrierGain.gain.linearRampToValueAtTime(0.2, now + duration - 0.15);
    carrierGain.gain.linearRampToValueAtTime(0, now + duration);

    // Filter for character
    const filter = this.audioContext.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 500; // Slightly higher than alien (450)
    filter.Q.value = 4;

    carrier.connect(carrierGain);
    carrierGain.connect(filter);
    filter.connect(this.sfxGain);

    // Start oscillators
    carrier.start(now);
    carrier.stop(now + duration);
    lfo.start(now);
    lfo.stop(now + duration);

    this.activeSources.add(carrier);
    this.activeSources.add(lfo);

    // Cleanup
    this.trackedSetTimeout(() => {
      this.activeSources.delete(carrier);
      this.activeSources.delete(lfo);
    }, duration * 1000 + 100);
  }

  // Play alien buzz sound - short, distinctive buzz for single alien arrival
  public playAlienBuzz(): void {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }

    const now = this.audioContext.currentTime;
    const duration = 0.8; // Shorter than swarm

    // Create buzzing oscillator
    const carrier = this.audioContext.createOscillator();
    const carrierGain = this.audioContext.createGain();

    carrier.type = 'sawtooth'; // Harsher sound for distinctive buzz
    carrier.frequency.value = 220; // Lower than swarm

    // Create LFO for buzzing effect
    const lfo = this.audioContext.createOscillator();
    const lfoGain = this.audioContext.createGain();

    lfo.type = 'sine';
    lfo.frequency.value = 8.5; // Faster wobble for buzz
    lfoGain.gain.value = 40; // Modulation depth

    lfo.connect(lfoGain);
    lfoGain.connect(carrier.frequency);

    // Volume envelope - quick fade in, sustain, fade out
    carrierGain.gain.setValueAtTime(0, now);
    carrierGain.gain.linearRampToValueAtTime(0.3, now + 0.1);
    carrierGain.gain.linearRampToValueAtTime(0.3, now + duration - 0.2);
    carrierGain.gain.linearRampToValueAtTime(0, now + duration);

    // Filter for character
    const filter = this.audioContext.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 450;
    filter.Q.value = 4; // Narrow band for focused buzz

    carrier.connect(carrierGain);
    carrierGain.connect(filter);
    filter.connect(this.sfxGain);

    // Start oscillators
    carrier.start(now);
    carrier.stop(now + duration);
    lfo.start(now);
    lfo.stop(now + duration);

    this.activeSources.add(carrier);
    this.activeSources.add(lfo);

    // Cleanup
    this.trackedSetTimeout(() => {
      this.activeSources.delete(carrier);
      this.activeSources.delete(lfo);
    }, duration * 1000 + 100);
  }

  // Play welcoming title screen sound - grand, inviting fanfare
  public playWelcome(): void {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }

    const now = this.audioContext.currentTime;
    const duration = 2.0;

    // Create majestic chord progression (power chord + fifth)
    const notes = [
      { freq: 220, delay: 0, duration: 1.5 },      // A3
      { freq: 330, delay: 0.15, duration: 1.35 },  // E4
      { freq: 440, delay: 0.3, duration: 1.2 },    // A4
      { freq: 660, delay: 0.45, duration: 1.05 },  // E5
    ];

    notes.forEach(note => {
      const osc = this.audioContext.createOscillator();
      const gainNode = this.audioContext.createGain();
      const filter = this.audioContext.createBiquadFilter();

      osc.type = 'triangle'; // Warm, full sound
      osc.frequency.setValueAtTime(note.freq, now + note.delay);

      // Low-pass filter for warmth
      filter.type = 'lowpass';
      filter.frequency.value = 2000;
      filter.Q.value = 1;

      // Envelope - swell and fade
      gainNode.gain.setValueAtTime(0, now + note.delay);
      gainNode.gain.linearRampToValueAtTime(0.2, now + note.delay + 0.3);
      gainNode.gain.linearRampToValueAtTime(0.15, now + note.delay + note.duration * 0.7);
      gainNode.gain.exponentialRampToValueAtTime(0.001, now + note.delay + note.duration);

      osc.connect(filter);
      filter.connect(gainNode);
      gainNode.connect(this.sfxGain);

      osc.start(now + note.delay);
      osc.stop(now + note.delay + note.duration);

      this.activeSources.add(osc);

      this.trackedSetTimeout(() => {
        this.activeSources.delete(osc);
      }, (note.delay + note.duration) * 1000 + 50);
    });

    // Add bright sparkle overtones
    const sparkleOsc = this.audioContext.createOscillator();
    const sparkleGain = this.audioContext.createGain();
    const sparkleFilter = this.audioContext.createBiquadFilter();

    sparkleOsc.type = 'sine';
    sparkleOsc.frequency.setValueAtTime(1760, now + 0.5); // A6
    sparkleOsc.frequency.exponentialRampToValueAtTime(3520, now + duration);

    sparkleFilter.type = 'highpass';
    sparkleFilter.frequency.value = 1000;
    sparkleFilter.Q.value = 1;

    sparkleGain.gain.setValueAtTime(0, now + 0.5);
    sparkleGain.gain.linearRampToValueAtTime(0.15, now + 0.7);
    sparkleGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    sparkleOsc.connect(sparkleFilter);
    sparkleFilter.connect(sparkleGain);
    sparkleGain.connect(this.sfxGain);

    sparkleOsc.start(now + 0.5);
    sparkleOsc.stop(now + duration);

    this.activeSources.add(sparkleOsc);

    this.trackedSetTimeout(() => {
      this.activeSources.delete(sparkleOsc);
    }, duration * 1000 + 50);
  }

  // Play triumphant level-up sound - celebratory fanfare for wave progression
  public playLevelUp(): void {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }

    const now = this.audioContext.currentTime;
    const duration = 1.2;

    // Create triumphant ascending chord progression (C → E → G major triad)
    const notes = [
      { freq: 261.63, delay: 0, duration: 0.8 },      // C4
      { freq: 329.63, delay: 0.1, duration: 0.7 },    // E4
      { freq: 392.0, delay: 0.2, duration: 0.6 },     // G4
      { freq: 523.25, delay: 0.3, duration: 0.5 },    // C5 (octave up)
    ];

    notes.forEach(note => {
      const osc = this.audioContext.createOscillator();
      const gainNode = this.audioContext.createGain();
      const filter = this.audioContext.createBiquadFilter();

      osc.type = 'sine'; // Bright, clear sound
      osc.frequency.setValueAtTime(note.freq, now + note.delay);

      // Low-pass filter for smoothness
      filter.type = 'lowpass';
      filter.frequency.value = 3000;
      filter.Q.value = 1;

      // Envelope - quick attack, sustained, then fade
      gainNode.gain.setValueAtTime(0, now + note.delay);
      gainNode.gain.linearRampToValueAtTime(0.25, now + note.delay + 0.05);
      gainNode.gain.linearRampToValueAtTime(0.2, now + note.delay + note.duration * 0.6);
      gainNode.gain.exponentialRampToValueAtTime(0.001, now + note.delay + note.duration);

      osc.connect(filter);
      filter.connect(gainNode);
      gainNode.connect(this.sfxGain);

      osc.start(now + note.delay);
      osc.stop(now + note.delay + note.duration);

      this.activeSources.add(osc);

      this.trackedSetTimeout(() => {
        this.activeSources.delete(osc);
      }, (note.delay + note.duration) * 1000 + 50);
    });

    // Add bright victory sparkles - multiple layers
    for (let i = 0; i < 3; i++) {
      const sparkleOsc = this.audioContext.createOscillator();
      const sparkleGain = this.audioContext.createGain();
      const sparkleFilter = this.audioContext.createBiquadFilter();

      sparkleOsc.type = 'sine';
      const delay = 0.2 + i * 0.15;
      const sparkleDuration = 0.6;
      sparkleOsc.frequency.setValueAtTime(1760 + i * 880, now + delay); // A6, E7, B7
      sparkleOsc.frequency.exponentialRampToValueAtTime(3520 + i * 880, now + delay + sparkleDuration);

      sparkleFilter.type = 'highpass';
      sparkleFilter.frequency.value = 1500;
      sparkleFilter.Q.value = 1;

      sparkleGain.gain.setValueAtTime(0, now + delay);
      sparkleGain.gain.linearRampToValueAtTime(0.2, now + delay + 0.05);
      sparkleGain.gain.exponentialRampToValueAtTime(0.001, now + delay + sparkleDuration);

      sparkleOsc.connect(sparkleFilter);
      sparkleFilter.connect(sparkleGain);
      sparkleGain.connect(this.sfxGain);

      sparkleOsc.start(now + delay);
      sparkleOsc.stop(now + delay + sparkleDuration);

      this.activeSources.add(sparkleOsc);

      this.trackedSetTimeout(() => {
        this.activeSources.delete(sparkleOsc);
      }, (delay + sparkleDuration) * 1000 + 50);
    }

    // Add triumphant brass-like layer for fanfare feel
    const fanfareOsc = this.audioContext.createOscillator();
    const fanfareGain = this.audioContext.createGain();
    const fanfareFilter = this.audioContext.createBiquadFilter();

    fanfareOsc.type = 'sawtooth'; // Brighter, more energetic
    fanfareOsc.frequency.setValueAtTime(523.25, now + 0.15); // C5
    fanfareOsc.frequency.linearRampToValueAtTime(783.99, now + 0.5); // G5 (fifth up)

    fanfareFilter.type = 'bandpass';
    fanfareFilter.frequency.value = 800;
    fanfareFilter.Q.value = 2;

    fanfareGain.gain.setValueAtTime(0, now + 0.15);
    fanfareGain.gain.linearRampToValueAtTime(0.18, now + 0.25);
    fanfareGain.gain.linearRampToValueAtTime(0.12, now + 0.7);
    fanfareGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    fanfareOsc.connect(fanfareFilter);
    fanfareFilter.connect(fanfareGain);
    fanfareGain.connect(this.sfxGain);

    fanfareOsc.start(now + 0.15);
    fanfareOsc.stop(now + duration);

    this.activeSources.add(fanfareOsc);

    this.trackedSetTimeout(() => {
      this.activeSources.delete(fanfareOsc);
    }, duration * 1000 + 50);
  }

  // Play asteroid collision sound - quiet, muffled "dum" on low frequencies
  public playAsteroidCollision(relativeSpeed?: number): void {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }

    const now = this.audioContext.currentTime;
    const duration = 0.15; // Short, quick impact sound

    // Scale volume and frequency based on relative speed (how hard they hit)
    const speed = relativeSpeed || 1.0;
    const volumeScale = Math.min(speed / 5.0, 1.0); // Cap at 1.0
    const freqScale = 0.8 + volumeScale * 0.4; // 0.8x to 1.2x frequency based on speed

    // Deep, muffled bass "dum" - very low frequency
    const bassOsc = this.audioContext.createOscillator();
    const bassGain = this.audioContext.createGain();
    const bassFilter = this.audioContext.createBiquadFilter();

    bassOsc.type = 'sine'; // Smooth, clean tone
    bassOsc.frequency.setValueAtTime(40 * freqScale, now); // Very low, deep
    bassOsc.frequency.exponentialRampToValueAtTime(25 * freqScale, now + duration); // Drop even lower

    // Low-pass filter to muffle and make it sound distant/subdued
    bassFilter.type = 'lowpass';
    bassFilter.frequency.setValueAtTime(200, now); // Cut off high frequencies
    bassFilter.Q.value = 0.5; // Gentle slope

    // Very quiet volume - subtle, doesn't overpower the soundtrack
    bassGain.gain.setValueAtTime(0, now);
    bassGain.gain.linearRampToValueAtTime(0.08 * volumeScale, now + 0.01); // Quiet attack
    bassGain.gain.exponentialRampToValueAtTime(0.001, now + duration); // Quick decay

    bassOsc.connect(bassFilter);
    bassFilter.connect(bassGain);
    bassGain.connect(this.sfxGain);

    // Add subtle noise layer for texture (very quiet)
    const noiseBuffer = this.createNoiseBuffer(duration * 0.5);
    const noiseSource = this.audioContext.createBufferSource();
    noiseSource.buffer = noiseBuffer;

    const noiseFilter = this.audioContext.createBiquadFilter();
    noiseFilter.type = 'lowpass';
    noiseFilter.frequency.setValueAtTime(150, now); // Very low cutoff
    noiseFilter.Q.value = 0.5;

    const noiseGain = this.audioContext.createGain();
    noiseGain.gain.setValueAtTime(0, now);
    noiseGain.gain.linearRampToValueAtTime(0.03 * volumeScale, now + 0.005); // Even quieter
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + duration * 0.5);

    noiseSource.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(this.sfxGain);

    // Start all sources
    bassOsc.start(now);
    bassOsc.stop(now + duration);
    noiseSource.start(now);
    noiseSource.stop(now + duration * 0.5);

    this.activeSources.add(bassOsc);
    this.activeSources.add(noiseSource);

    // Cleanup
    this.trackedSetTimeout(() => {
      this.activeSources.delete(bassOsc);
      this.activeSources.delete(noiseSource);
    }, duration * 1000 + 50);
  }

  // Play black hole sound - deep gravitational warping with oscillating tone
  public playBlackHole(): void {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }

    const now = this.audioContext.currentTime;
    const duration = 3.0; // Long, sustained sound

    // Create very deep sub-bass for gravitational pull
    const deepOsc = this.audioContext.createOscillator();
    const deepGain = this.audioContext.createGain();

    deepOsc.type = 'sine';
    deepOsc.frequency.setValueAtTime(40, now); // Very deep rumble
    deepOsc.frequency.linearRampToValueAtTime(30, now + duration); // Descend further

    deepGain.gain.setValueAtTime(0, now);
    deepGain.gain.linearRampToValueAtTime(0.6, now + 0.3);
    deepGain.gain.linearRampToValueAtTime(0.4, now + duration - 0.5);
    deepGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    deepOsc.connect(deepGain);
    deepGain.connect(this.sfxGain);

    // Create warbling mid-tone for eerie effect
    const midOsc = this.audioContext.createOscillator();
    const midGain = this.audioContext.createGain();
    const lfo = this.audioContext.createOscillator();
    const lfoGain = this.audioContext.createGain();

    midOsc.type = 'triangle';
    midOsc.frequency.value = 220; // Base frequency

    // LFO for warbling effect
    lfo.type = 'sine';
    lfo.frequency.value = 3.3; // 3.3 Hz wobble
    lfoGain.gain.value = 60; // Modulation depth

    lfo.connect(lfoGain);
    lfoGain.connect(midOsc.frequency);

    midGain.gain.setValueAtTime(0, now);
    midGain.gain.linearRampToValueAtTime(0.2, now + 0.5);
    midGain.gain.linearRampToValueAtTime(0.15, now + duration - 0.8);
    midGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    midOsc.connect(midGain);
    midGain.connect(this.sfxGain);

    // High-pitched gravitational "singing" effect
    const highOsc = this.audioContext.createOscillator();
    const highGain = this.audioContext.createGain();

    highOsc.type = 'sine';
    highOsc.frequency.setValueAtTime(1200, now);
    highOsc.frequency.exponentialRampToValueAtTime(800, now + duration);

    highGain.gain.setValueAtTime(0, now + 0.8);
    highGain.gain.linearRampToValueAtTime(0.12, now + 1.2);
    highGain.gain.linearRampToValueAtTime(0.08, now + duration - 0.5);
    highGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    highOsc.connect(highGain);
    highGain.connect(this.sfxGain);

    // Start all oscillators
    deepOsc.start(now);
    deepOsc.stop(now + duration);
    midOsc.start(now);
    midOsc.stop(now + duration);
    lfo.start(now);
    lfo.stop(now + duration);
    highOsc.start(now + 0.8);
    highOsc.stop(now + duration);

    this.activeSources.add(deepOsc);
    this.activeSources.add(midOsc);
    this.activeSources.add(lfo);
    this.activeSources.add(highOsc);

    // Cleanup
    this.trackedSetTimeout(() => {
      this.activeSources.delete(deepOsc);
      this.activeSources.delete(midOsc);
      this.activeSources.delete(lfo);
      this.activeSources.delete(highOsc);
    }, duration * 1000 + 100);
  }

  // Torpedo launch — buzzing hum, no pitch sweep (not water-drop)
  public playFreezeWarning(): void {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }

    const now = this.audioContext.currentTime;
    const duration = 0.5;

    // Constant low sawtooth through lowpass — buzzy hum character
    const osc1 = this.audioContext.createOscillator();
    const filter = this.audioContext.createBiquadFilter();
    const gainNode = this.audioContext.createGain();

    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(140, now); // Constant pitch — no sweep

    filter.type = 'lowpass';
    filter.frequency.value = 350;
    filter.Q.value = 2;

    // LFO on gain for pulsing buzz (bee-like)
    const lfo = this.audioContext.createOscillator();
    const lfoGain = this.audioContext.createGain();
    lfo.type = 'sine';
    lfo.frequency.value = 8; // Slow pulse, not alarm-y fast
    lfoGain.gain.value = 0.15;
    lfo.connect(lfoGain);
    lfoGain.connect(gainNode.gain);

    gainNode.gain.setValueAtTime(0.25, now);
    gainNode.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc1.connect(filter);
    filter.connect(gainNode);
    gainNode.connect(this.sfxGain);

    osc1.start(now);
    lfo.start(now);
    osc1.stop(now + duration);
    lfo.stop(now + duration);

    this.activeSources.add(osc1);
    this.activeSources.add(lfo);

    this.trackedSetTimeout(() => {
      this.activeSources.delete(osc1);
      this.activeSources.delete(lfo);
    }, duration * 1000 + 50);
  }

  // Freeze hit sound - icy shattering effect with deep rumble
  public playFreezeHit(): void {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }

    const now = this.audioContext.currentTime;
    const duration = 0.8;

    // Icy crystal shatter - high frequency burst
    const osc1 = this.audioContext.createOscillator();
    const osc2 = this.audioContext.createOscillator();
    const gainNode = this.audioContext.createGain();
    const filter = this.audioContext.createBiquadFilter();

    osc1.type = 'sawtooth';
    osc2.type = 'square';

    // High pitch crash descending rapidly (ice cracking)
    osc1.frequency.setValueAtTime(2400, now);
    osc1.frequency.exponentialRampToValueAtTime(200, now + duration * 0.3);
    osc1.frequency.setValueAtTime(200, now + duration * 0.3);
    osc1.frequency.exponentialRampToValueAtTime(80, now + duration);

    osc2.frequency.setValueAtTime(3600, now);
    osc2.frequency.exponentialRampToValueAtTime(400, now + duration * 0.25);
    osc2.frequency.setValueAtTime(400, now + duration * 0.25);
    osc2.frequency.exponentialRampToValueAtTime(120, now + duration);

    // Lowpass filter that closes (muffled freeze effect)
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(4000, now);
    filter.frequency.exponentialRampToValueAtTime(300, now + duration * 0.5);
    filter.Q.value = 5;

    gainNode.gain.setValueAtTime(0.5, now);
    gainNode.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gainNode);
    gainNode.connect(this.sfxGain);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + duration);
    osc2.stop(now + duration);

    this.activeSources.add(osc1);
    this.activeSources.add(osc2);

    this.trackedSetTimeout(() => {
      this.activeSources.delete(osc1);
      this.activeSources.delete(osc2);
    }, duration * 1000 + 50);
  }

  // Happy pickup sound for rapid fire powerup - fast ascending arpeggio
  public playRapidFirePickup(): void {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }

    const now = this.audioContext.currentTime;

    // Fast ascending notes — energetic, like rapid fire itself
    const notes = [523, 659, 784, 1047]; // C5, E5, G5, C6
    notes.forEach((freq, i) => {
      const osc = this.audioContext.createOscillator();
      const gain = this.audioContext.createGain();

      osc.type = 'square';
      osc.frequency.value = freq;

      const t = now + i * 0.06;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.15, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.15);

      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.15);
      this.activeSources.add(osc);

      this.trackedSetTimeout(() => this.activeSources.delete(osc), (i * 0.06 + 0.15) * 1000 + 50);
    });
  }

  // Happy pickup sound for spread shot powerup - wide chord fanfare
  public playSpreadShotPickup(): void {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }

    const now = this.audioContext.currentTime;

    // Wide triad chord — "spreads" across frequencies like the bullets
    const notes = [392, 494, 587, 784]; // G4, B4, D5, G5
    notes.forEach((freq, i) => {
      const osc = this.audioContext.createOscillator();
      const gain = this.audioContext.createGain();

      osc.type = 'sine';
      osc.frequency.value = freq;

      // Staggered start like bullets fanning out
      const t = now + i * 0.04;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.12, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.4);

      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.4);
      this.activeSources.add(osc);

      this.trackedSetTimeout(() => this.activeSources.delete(osc), (i * 0.04 + 0.4) * 1000 + 50);
    });

    // Sparkle on top
    const sparkle = this.audioContext.createOscillator();
    const sparkleGain = this.audioContext.createGain();
    sparkle.type = 'triangle';
    sparkle.frequency.value = 1600;
    sparkleGain.gain.setValueAtTime(0, now + 0.15);
    sparkleGain.gain.linearRampToValueAtTime(0.08, now + 0.17);
    sparkleGain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
    sparkle.connect(sparkleGain);
    sparkleGain.connect(this.sfxGain);
    sparkle.start(now + 0.15);
    sparkle.stop(now + 0.5);
    this.activeSources.add(sparkle);

    this.trackedSetTimeout(() => this.activeSources.delete(sparkle), 550);
  }

  // Happy pickup sound for long range powerup - soaring ascending tone
  public playLongRangePickup(): void {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }

    const now = this.audioContext.currentTime;

    // Soaring single note that climbs high — like a bullet going far
    const osc = this.audioContext.createOscillator();
    const gain = this.audioContext.createGain();
    const vibrato = this.audioContext.createOscillator();
    const vibratoGain = this.audioContext.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(400, now);
    osc.frequency.exponentialRampToValueAtTime(1200, now + 0.3);
    osc.frequency.exponentialRampToValueAtTime(800, now + 0.6);

    // Gentle vibrato for warmth
    vibrato.type = 'sine';
    vibrato.frequency.value = 6;
    vibratoGain.gain.value = 15;
    vibrato.connect(vibratoGain);
    vibratoGain.connect(osc.frequency);

    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.2, now + 0.05);
    gain.gain.setValueAtTime(0.2, now + 0.25);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);

    osc.connect(gain);
    gain.connect(this.sfxGain);

    osc.start(now);
    vibrato.start(now);
    osc.stop(now + 0.6);
    vibrato.stop(now + 0.6);

    this.activeSources.add(osc);
    this.activeSources.add(vibrato);

    this.trackedSetTimeout(() => {
      this.activeSources.delete(osc);
      this.activeSources.delete(vibrato);
    }, 650);
  }

  // Load and play MP3 background music from public folder
  // Cycles through all background music tracks in the public folder based on the current level
  public playBackgroundMusicMP3(level: number = 1): void {
    // Determine which track to play based on level, cycling through all available tracks
    const tracks = [
      '/amiga_forever.mp3',
      '/amiga_forever 02.mp3',
      '/amiga_forever 03.mp3',
      '/commodore_64.mp3',
      '/galactic_memories.mp3'
    ];
    const trackFile = tracks[(level - 1) % tracks.length];

    // If music is already playing the correct track, don't restart
    if (this.backgroundMusic && this.backgroundMusic.src.endsWith(trackFile)) {
      return;
    }

    // Stop current music if playing
    if (this.backgroundMusic) {
      this.backgroundMusic.pause();
      this.backgroundMusic.currentTime = 0;
    }

    // Create new audio element with selected track
    this.backgroundMusic = new Audio(trackFile);
    this.backgroundMusic.loop = true;
    this.backgroundMusic.volume = 0.25; // 25% volume as requested

    // Create new media source (must create new one for each Audio element)
    this.backgroundMusicSource = this.audioContext.createMediaElementSource(this.backgroundMusic);
    this.backgroundMusicSource.connect(this.musicGain);

    // Start playing
    this.backgroundMusic.play().catch(error => {
      console.warn('Failed to play background music:', error);
    });
  }

  // Stop background music (resets to beginning)
  public stopBackgroundMusic(): void {
    if (this.backgroundMusic) {
      this.backgroundMusic.pause();
      this.backgroundMusic.currentTime = 0;
    }
  }

  // Pause background music at current position (for pause menu)
  public pauseBackgroundMusic(): void {
    if (this.backgroundMusic && !this.backgroundMusic.paused) {
      this.backgroundMusic.pause();
    }
  }

  // Resume background music from paused position (for unpause)
  public resumeBackgroundMusic(): void {
    if (this.backgroundMusic && this.backgroundMusic.paused) {
      this.backgroundMusic.play().catch(error => {
        console.warn('Failed to resume background music:', error);
      });
    }
  }

  // Resume audio context (needed for browsers that require user interaction)
  public resume(): void {
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume();
    }

    // Resume background music if it was playing
    if (this.backgroundMusic && this.backgroundMusic.paused) {
      this.backgroundMusic.play().catch(error => {
        console.warn('Failed to resume background music:', error);
      });
    }
  }

  // Clean up all active sounds
  public stopAll(): void {
    this.activeSources.forEach(source => {
      try {
        source.stop();
      } catch (e) {
        // Source might already be stopped
      }
    });
    this.activeSources.clear();
  }

  // Set stereo pan position for SFX (-1 = left, 0 = center, 1 = right)
  public setPan(panValue: number): void {
    if (this.pannerNode) {
      this.pannerNode.pan.value = Math.max(-1, Math.min(1, panValue));
    }
  }

  // Reset SFX panning to center
  public resetPan(): void {
    this.setPan(0);
  }

  // Play an SFX with positional panning based on screen position
  public playPositionalSfx(soundName: string, screenX: number, screenWidth: number): void {
    const pan = (screenX / screenWidth) * 2 - 1;
    this.setPan(pan);

    switch (soundName) {
      case 'explosion':
        this.playExplosion();
        break;
      case 'hit':
        this.playHit();
        break;
      default:
        console.warn(`Unknown positional SFX sound: ${soundName}`);
        this.resetPan();
        return;
    }

    // Reset panning after sound duration to avoid lingering pan on next sounds
    this.trackedSetTimeout(() => {
      this.resetPan();
    }, 300);
  }

  // Update music intensity based on danger level (0 = calm, 1+ = intense)
  // Uses smooth lerp transitions for gradual changes
  public updateMusicIntensity(dangerLevel: number): void {
    const now = performance.now();
    // Throttle updates to avoid excessive gain changes
    if (now - this.lastMusicVolumeUpdate < 200) return;

    this.targetDangerLevel = Math.max(0, Math.min(1, dangerLevel));

    // Smooth lerp: move current toward target at a controlled rate
    const lerpFactor = 1 - Math.pow(0.001, this.musicIntensityLerpSpeed * 0.016);
    this.currentDangerLevel += (this.targetDangerLevel - this.currentDangerLevel) * lerpFactor;

    // Calculate intensity-based volume adjustment
    // Calm state: base music volume
    // Intense state: increase volume by ~25% for "tension" feel
    const calmVolume = 0.55;
    const intenseVolumeBoost = 0.25;
    const adjustedMusicGain = calmVolume + (intenseVolumeBoost * this.currentDangerLevel);

    // Apply smooth gain change to music layer
    if (this.musicGain) {
      this.musicGain.gain.value = adjustedMusicGain;
    }

    this.lastMusicVolumeUpdate = now;
  }
}
