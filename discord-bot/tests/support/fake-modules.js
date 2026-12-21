// Lets the REAL worker.js run inside a test without a network or native driver:
//  - express / cors / body-parser are replaced by tiny recorders (worker.js only registers routes on them)
//  - sqlite3 is replaced by the node:sqlite based shim
const Module = require('module');
const shim = require('./sqlite3-shim');

function fakeExpress() {
  const app = {
    routes: { GET: {}, POST: {} },
    use() {},
    get(p, h) { app.routes.GET[p] = h; },
    post(p, h) { app.routes.POST[p] = h; },
    listen(port, cb) { app.port = port; app.ready = Promise.resolve().then(cb); return { close() {} }; },
  };
  fakeExpress.lastApp = app;
  return app;
}
fakeExpress.json = () => () => {};

const fakes = {
  express: fakeExpress,
  cors: () => () => {},
  'body-parser': { json: () => () => {} },
  sqlite3: shim,
};

function install() {
  const original = Module._load;
  Module._load = function patched(request, ...rest) {
    if (Object.prototype.hasOwnProperty.call(fakes, request)) return fakes[request];
    return original.call(this, request, ...rest);
  };
  return () => { Module._load = original; };
}

function makeRes() {
  return {
    statusCode: 200,
    body: undefined,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    send(b) { this.body = b; return this; },
  };
}

module.exports = { install, fakeExpress, makeRes };
