'use strict';
const { config, mintToken } = require('../core.js');

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'POST only' });
    return;
  }
  try {
    const out = await mintToken(req.body || {}, config());
    res.status(out.status).json(out.json);
  } catch (e) {
    res.status(500).json({ error: e.message || 'server error' });
  }
};
