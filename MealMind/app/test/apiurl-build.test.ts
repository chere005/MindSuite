// #166: EXPO_PUBLIC_API_URL must reach the bundle (Metro cache key).
import { describe, expect, test } from 'vitest';
import { publicEnvCacheVersion } from '../metro-cache.js';

describe('Metro cache key', () => {
  test('unset env keeps the base version', () => {
    expect(publicEnvCacheVersion({ PATH: '/bin' }, '1.0')).toBe('1.0');
  });
  test('changing EXPO_PUBLIC_API_URL changes the key; the same value does not', () => {
    const a = publicEnvCacheVersion({ EXPO_PUBLIC_API_URL: 'https://a.example/api' });
    const b = publicEnvCacheVersion({ EXPO_PUBLIC_API_URL: 'https://b.example/api' });
    expect(a).not.toBe(b);
    expect(a).not.toBe('1.0');
    expect(publicEnvCacheVersion({ EXPO_PUBLIC_API_URL: 'https://a.example/api', OTHER: 'x' })).toBe(a);
  });
});
