/**
 * The web launcher sets the deployment prefix. Native asset paths stay
 * relative to the app bundle. The release lane supplies the Apple team from
 * the machine's untracked configuration.
 */
module.exports = ({ config }) => {
  config = { ...config, plugins: [...(config.plugins || []), require('../../../packages/typography/expo')(__dirname)] };
  if (process.env.PLANMIND_WEB === '1') {
    config = { ...config, experiments: { ...config.experiments, baseUrl: '/PlanMind' } };
  }
  const team = process.env.APPLE_TEAM_ID;
  return team ? { ...config, ios: { ...config.ios, appleTeamId: team } } : config;
};
