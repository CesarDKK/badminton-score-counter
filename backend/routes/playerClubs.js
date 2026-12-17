const express = require('express');
const router = express.Router();
const { query } = require('../config/database');

// GET /api/player-clubs — navn->klub fra de importerede turneringer (offentlig).
// Bruges til klublogoet ud for navnet på TV, oversigt og tablet.
router.get('/', async (req, res, next) => {
    try {
        const raekker = await query('SELECT player_name AS name, club FROM tournament_player_clubs');
        const byName = new Map();
        for (const r of raekker) if (r.name && r.club) byName.set(r.name, r.club);
        res.json([...byName.entries()].map(([name, club]) => ({ name, club })));
    } catch (error) { next(error); }
});

module.exports = router;
