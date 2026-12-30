'use strict';
const { config, control } = require('../core.js');

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'POST only' });
    return;
  }
  try {
    const out = await control(req.body || {}, req, config());
    res.status(out.status).json(out.json);
  } catch (e) {
    res.status(500).json({ error: e.message || 'server error' });
  }
};
