/** What the app's pure modules read from react-native, for vitest (node has no React Native). */
export const Platform = { OS: 'web', select: (o: Record<string, unknown>) => o.web ?? o.default };
export const Dimensions = { get: () => ({ width: 1360, height: 900 }) };
export const AppState = { currentState: 'active', addEventListener: () => ({ remove() {} }) };
