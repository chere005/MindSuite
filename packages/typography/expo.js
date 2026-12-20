// The Expo config plugin embeds the family before the first native render.
const path = require('node:path');
module.exports = project => {
  const root = path.relative(project, __dirname).split(path.sep).join("/");
  const fontDefinitions = [
    '400Regular', '500Medium', '600SemiBold', '700Bold',
    '400Regular_Italic', '600SemiBold_Italic', '700Bold_Italic',
  ].map(face => ({
    path: root + '/SourceSans3_' + face + '.ttf',
    weight: Number(face.slice(0, 3)),
    style: face.endsWith('_Italic') ? 'italic' : 'normal',
  }));

  return ['expo-font', {
    ios: { fonts: fontDefinitions.map(face => face.path) },
    android: { fonts: [{ fontFamily: 'Source Sans 3', fontDefinitions }] },
  }];
};
