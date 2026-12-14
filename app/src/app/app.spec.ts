import { describe, expect, it } from 'vitest';
import {
  channelsFromSpeakers,
  cmdChannelLevel,
  encodeHalfStep,
  initialState,
  parseHalfStep,
  parseLine,
  soundFamily,
  channelLayout,
  describeSignal,
  isNoSignal,
  sampleRateLabel,
  volumeCeiling,
  volumeUpAction,
} from './core/protocol';

describe('protocol', () => {
  it('encodes and parses half steps', () => {
    expect(parseHalfStep('50')).toBe(50);
    expect(parseHalfStep('535')).toBe(53.5);
    expect(parseHalfStep('05')).toBe(5);
    expect(encodeHalfStep(50)).toBe('50');
    expect(encodeHalfStep(53.5)).toBe('535');
    expect(encodeHalfStep(5)).toBe('05');
    expect(encodeHalfStep(38.5)).toBe('385');
  });

  it('builds channel level commands', () => {
    expect(cmdChannelLevel('SL', 5)).toBe('CVSL 55');
    expect(cmdChannelLevel('SW', -2.5)).toBe('CVSW 475');
    expect(cmdChannelLevel('C', 0)).toBe('CVC 50');
    expect(cmdChannelLevel('FL', 20)).toBe('CVFL 62');
  });

  it('parses status lines captured from an NR1506', () => {
    let s = initialState();
    const apply = (line: string) => {
      const r = parseLine(line, s);
      if (r) s = { ...s, ...r.patch };
      return r;
    };
    apply('PWSTANDBY');
    apply('MV61');
    apply('MVMAX 98');
    apply('MSSTEREO');
    apply('CVFL 50');
    apply('CVSW 535');
    expect(apply('CVEND')?.cvEnd).toBe(true);
    apply('ECOAUTO');
    apply('DIM BRI');
    apply('PSMULTEQ:OFF');
    apply('PSDIL OFF');
    apply('PSDIL 50');
    apply('SSSPCFRO SMA');
    apply('SSSPCCEN SMA');
    apply('SSSPCSUA SMA');
    apply('SSSPCSWF YES');
    apply('SSCFRFRO 080');
    apply('SSCFRALL 090');
    apply('SSLFL 120');
    apply('SSFUNSAT/CBL CBL/SAT');

    expect(s.power).toBe('STANDBY');
    expect(s.volumeDb).toBe(-19);
    expect(s.volumeMaxDb).toBe(18);
    expect(s.soundMode).toBe('STEREO');
    expect(s.channelLevels).toEqual({ FL: 0, SW: 3.5 });
    expect(s.eco).toBe('AUTO');
    expect(s.dimmer).toBe('BRI');
    expect(s.multEq).toBe('OFF');
    expect(s.dialogLevelOn).toBe(false);
    expect(s.dialogLevelDb).toBe(0);
    expect(s.crossover['FRO']).toBe('080');
    expect(s.lpf).toBe('120');
    expect(s.sourceNames['SAT/CBL']).toBe('CBL/SAT');
    expect(channelsFromSpeakers(s.speakers)).toEqual(['FL', 'FR', 'C', 'SW', 'SL', 'SR']);
  });

  it('classifies sound modes', () => {
    expect(soundFamily('STEREO')).toBe('STEREO');
    expect(soundFamily('MCH STEREO')).toBe('MCH');
    expect(soundFamily('DOLBY PL2 C')).toBe('DOLBY');
    expect(soundFamily('DTS NEO:6 M')).toBe('DTS');
    expect(soundFamily('PURE DIRECT')).toBe('PURE');
    expect(soundFamily('VIRTUAL')).toBe('VIRTUAL');
  });
});

describe('volume limit', () => {
  it('caps the ceiling at the receiver maximum', () => {
    expect(volumeCeiling(null, 18)).toBe(18);
    expect(volumeCeiling(-15, 18)).toBe(-15);
    expect(volumeCeiling(30, 18)).toBe(18);
  });

  it('never steps above the limit', () => {
    expect(volumeUpAction(-20, -15)).toBe('step');
    expect(volumeUpAction(-15.5, -15)).toBe('step');
    expect(volumeUpAction(-15, -15)).toBeNull();
    expect(volumeUpAction(-10, -15)).toBeNull();
    expect(volumeUpAction(null, -15)).toBeNull();
    expect(volumeUpAction(-15.2, -15)).toBe(-15);
  });
});

describe('signal info', () => {
  it('parses signal lines captured from an NR1506 (DTS-HD MA from Blu-ray)', () => {
    let s = initialState();
    for (const line of ['SDHDMI', 'SSINFAISSIG 09', 'SSINFAISFOR 3/2/.1', 'SSINFAISFSV 48K']) {
      const r = parseLine(line, s);
      if (r) s = { ...s, ...r.patch };
    }
    expect(s.inputMode).toBe('HDMI');
    expect(s.signalCode).toBe('09');
    expect(s.signalChannels).toBe('3/2/.1');
    expect(s.sampleRate).toBe('48K');
  });

  it('describes verified and unknown codes', () => {
    expect(describeSignal('02')).toEqual({ label: 'PCM' });
    expect(describeSignal('05')?.label).toBe('Dolby TrueHD');
    expect(describeSignal('07')?.probable).toBe(true);
    expect(describeSignal('42')).toEqual({ label: 'Code 42', probable: true });
    expect(describeSignal(null)).toBeNull();
  });

  it('formats channel layouts and sample rates', () => {
    expect(channelLayout('3/2/.1')).toBe('5.1');
    expect(channelLayout('2/0/.0')).toBe('2.0');
    expect(channelLayout('3/4/.1')).toBe('7.1');
    expect(channelLayout('garbage')).toBeNull();
    expect(sampleRateLabel('48K')).toBe('48 kHz');
    expect(sampleRateLabel('44.1K')).toBe('44.1 kHz');
    expect(sampleRateLabel('NON')).toBeNull();
    expect(isNoSignal('NON')).toBe(true);
    expect(isNoSignal('48K')).toBe(false);
  });
});

describe('connection retries', () => {
  it('gives up after 3 consecutive failures', async () => {
    const { RetryPolicy, MAX_CONNECT_ATTEMPTS } = await import('./core/transport/transport');
    const p = new RetryPolicy();
    expect(MAX_CONNECT_ATTEMPTS).toBe(3);
    expect(p.fail()).toBe(1000);
    expect(p.fail()).toBe(2000);
    expect(p.fail()).toBeNull(); // third failure: stop and ask the user
    p.reset();
    expect(p.fail()).toBe(1000);
  });
});

describe('slider touch guard', () => {
  it('accepts mouse/keyboard and horizontal touch drags only', async () => {
    const { isDeliberateGesture } = await import('./shared/slider-guard');
    expect(isDeliberateGesture({ touch: false, cancelled: false, dx: 0, dy: 0 })).toBe(true);
    expect(isDeliberateGesture({ touch: true, cancelled: false, dx: 40, dy: 5 })).toBe(true);
    // finger passing over the slider while scrolling the page
    expect(isDeliberateGesture({ touch: true, cancelled: false, dx: 3, dy: 60 })).toBe(false);
    expect(isDeliberateGesture({ touch: true, cancelled: true, dx: 40, dy: 5 })).toBe(false);
    // a plain tap on the track
    expect(isDeliberateGesture({ touch: true, cancelled: false, dx: 0, dy: 0 })).toBe(false);
  });
});
