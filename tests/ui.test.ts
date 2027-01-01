import { describe, expect, it } from 'vitest';
import { SCENES } from '../src/scene/library';
import { fromHex, toHex } from '../src/ui/color';
import { decodeLink, encodeLink } from '../src/ui/link';
import { Pacer } from '../src/ui/pacer';

describe('links', () => {
  const { camera } = SCENES.diamonds();

  it('bring back the same scene and camera', () => {
    expect(decodeLink(`#${encodeLink('diamonds', camera)}`)).toEqual({ scene: 'diamonds', camera });
  });

  it.each(['', '#scene=nope', '#scene=constructor', '#view=1,2'])('ignore "%s"', (hash) => {
    expect(decodeLink(hash)).toBeNull();
  });

  it.each([
    '',
    '1,2,3',
    '0,0,0,x,0,0,40,0,5',
    '0,0,0,-5,0,0,40,0,5',
    '0,0,0,5,0,9,40,0,5',
    ',,,,,,,,',
  ])('fall back to the usual view for "%s"', (view) => {
    expect(decodeLink(`#scene=cornell&view=${view}`)).toEqual({ scene: 'cornell', camera: null });
  });
});

describe('colours', () => {
  it('survive a round trip', () => {
    for (const hex of ['#000000', '#ffffff', '#0a80f3', '#010203'])
      expect(toHex(fromHex(hex))).toBe(hex);
  });
  it('clamp values outside the screen range', () => {
    expect(toHex([-1, 0.5, 7])).toBe('#00bcff');
  });
});

describe('Pacer', () => {
  const settle = (fullCost: number, moving: boolean) => {
    const pacer = new Pacer();
    for (let i = 0; i < 60; i++) {
      const plan = pacer.plan(moving);
      pacer.report((fullCost * plan.samples) / plan.shrink ** 2, plan);
    }
    return pacer.plan(moving);
  };

  it('takes more samples on a fast graphics card', () => {
    expect(settle(2, false)).toEqual({ samples: 16, shrink: 1 });
    expect(settle(2, true)).toEqual({ samples: 1, shrink: 1 });
  });
  it('shrinks the image only while moving on a slow one', () => {
    expect(settle(80, false)).toEqual({ samples: 1, shrink: 1 });
    expect(settle(80, true)).toEqual({ samples: 1, shrink: 2 });
    expect(settle(9000, true)).toEqual({ samples: 1, shrink: 4 });
  });
});
