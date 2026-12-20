// Development pages bypass the HTML patch used by offline web exports.
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

module.exports = function withTypography(config) {
  const previous = config.server.enhanceMiddleware;
  const assets = new Map([
    ['/__suite_fonts/suite.css', 'text/css'],
    ['/__suite_fonts/source-sans-3.woff2', 'font/woff2'],
    ['/__suite_fonts/source-sans-3-italic.woff2', 'font/woff2'],
  ]);
  config.server.enhanceMiddleware = (metro, server) => {
    const next = previous ? previous(metro, server) : metro;
    return (request, response, done) => {
      const path = request.url.split('?')[0];
      if (!assets.has(path)) return next(request, response, done);
      response.setHeader('Content-Type', assets.get(path));
      response.end(readFileSync(join(__dirname, 'web', path.split('/').pop())));
    };
  };
  return config;
};
