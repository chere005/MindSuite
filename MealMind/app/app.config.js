/**
 * The web launcher sets the deployment prefix. Native asset paths must stay
 * relative to the app bundle. The release lane supplies the Apple team at
 * build time from the machine's untracked configuration.
 */
module.exports = ({ config }) => {
  config = { ...config, plugins: [...(config.plugins || []), require('../../packages/typography/expo')(__dirname)] };
  if (process.env.MEALMIND_WEB === '1') {
    config = { ...config, experiments: { ...config.experiments, baseUrl: '/MealMind' } };
  }
  const team = process.env.APPLE_TEAM_ID;
  return team ? { ...config, ios: { ...config.ios, appleTeamId: team } } : config;
};
