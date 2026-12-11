// Prüft js/config.js, weil sie von Hand bearbeitet wird: Syntax, Format, keine geheimen Schlüssel.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../js/config.js');
const cfg = globalThis.RS.config;

test('config.js lässt sich laden und ist vollständig oder ganz leer', () => {
  assert.equal(typeof cfg, 'object');
  assert.equal(!!cfg.supabaseUrl, !!cfg.supabaseKey, 'URL und Key nur zusammen eintragen');
});

test('Supabase-URL hat das richtige Format', { skip: !cfg.supabaseUrl }, () => {
  assert.match(cfg.supabaseUrl, /^https:\/\/[a-z0-9]+\.supabase\.co$/);
});

test('nur der öffentliche Publishable Key steht in config.js', { skip: !cfg.supabaseKey }, () => {
  assert.match(cfg.supabaseKey, /^sb_publishable_[A-Za-z0-9_-]+$/);
  assert.doesNotMatch(cfg.supabaseKey, /sb_secret_|service_role/);
});
