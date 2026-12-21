const express = require('express');
const cors = require('cors');
const path = require('path');

const { tenantMiddleware } = require('./middleware/tenant');

const authRoutes = require('./routes/auth');
const tournamentRoutes = require('./routes/tournaments');
const matchRoutes = require('./routes/matches');
const teamRoutes = require('./routes/teams');
const logoRoutes = require('./routes/logos');
const { kunBilleder, sikreUploadHeadere } = require('./utils/billedUpload');

const app = express();
const PORT = parseInt(process.env.PORT || '3001', 10);
const UPLOAD_DIR = process.env.UPLOAD_DIR || '/app/uploads';

// Stol ikke på X-Forwarded-*: klienten kan selv sende dem med, og med 'trust proxy'
// afgjorde X-Forwarded-Host klubben (req.hostname). Klubben tages nu fra Host, som nginx sætter.
app.set('trust proxy', false);
app.use(cors());
app.use(express.json({ limit: '5mb' }));

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Tenant middleware kører på ALLE requests og udleder klub fra subdomain.
// Sætter req.clubId / req.clubSubdomain / req.clubName (eller null på apex).
app.use(tenantMiddleware);

app.use('/api/auth', authRoutes);
app.use('/api/tournaments', tournamentRoutes);
app.use('/api', matchRoutes);
app.use('/api/teams', teamRoutes);
app.use('/api/logos', logoRoutes);

// Uploads serveres på alle klubbers subdomæner: kun billeder, og med en
// sandbox-CSP, så en fil aldrig kan køre scripts (se utils/billedUpload.js)
app.use('/api/uploads', kunBilleder, express.static(UPLOAD_DIR, {
  maxAge: '1d',
  immutable: false,
  setHeaders: sikreUploadHeadere,
}));

app.use((err, req, res, next) => {
  console.error('unhandled error', err);
  res.status(err.status || 500).json({ error: err.status >= 400 && err.status < 500 ? err.message : 'Internal error' });
});

const server = app.listen(PORT, '0.0.0.0', async () => {
  console.log(`Football backend listening on port ${PORT}`);

  // Seed landeflag i logo-biblioteket hvis ikke allerede tilstede
  try {
    const { seedFlags } = require('./utils/flagSeed');
    await seedFlags();
  } catch (err) {
    console.error('[flagSeed] failed:', err.message);
  }
});

// Nedlukning ved deploy. Node er proces 1 i containeren, og proces 1 dør ikke
// af SIGTERM af sig selv — uden dette venter Docker 10 s og slår så processen
// ihjel, hver gang containeren skiftes ud. Igangværende forespørgsler får op
// til 2 s, så lukkes resten, og databasepuljen afsluttes pænt.
function luk(signal) {
  console.log(`${signal} modtaget — lukker ned`);
  setTimeout(() => process.exit(0), 4000).unref();
  server.close(() => {
    require('./db').pool.end().catch(() => {}).finally(() => process.exit(0));
  });
  if (server.closeIdleConnections) server.closeIdleConnections();
  setTimeout(() => { if (server.closeAllConnections) server.closeAllConnections(); }, 2000).unref();
}
process.on('SIGTERM', () => luk('SIGTERM'));
process.on('SIGINT', () => luk('SIGINT'));
