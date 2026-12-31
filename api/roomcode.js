'use strict';
const { config, setRoomCode, readRoomCode } = require('../core.js');

module.exports = async (req, res) => {
  try {
    const c = config();
    if (req.method === 'GET') {
      const room = (req.query && req.query.room) || '';
      const code = await readRoomCode(c, String(room));
      res.status(200).json({ room, required: !!code });
      return;
    }
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'POST only' });
      return;
    }
    const out = await setRoomCode(req.body || {}, req, c);
    res.status(out.status).json(out.json);
  } catch (e) {
    res.status(500).json({ error: e.message || 'server error' });
  }
};
