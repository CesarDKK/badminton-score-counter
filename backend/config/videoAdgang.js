// Afspilleren i browseren kan ikke sende et login med. Den får i stedet en adresse med et token, der
// kun gælder den ene video, og kun nogle timer. Det er underskrevet med sin egen nøgle, så det
// ikke kan bruges som login. Hver gang der hentes, tjekkes adgangen forfra, som ved alle andre kald.
const jwt = require('jsonwebtoken');
const { clubAdminAuth } = require('../middleware/clubAdminAuth');

const noegle = () => `${process.env.JWT_SECRET}:dokument-video`;

function token(clubAdmin, fil, udgave) {
    const { iat, exp, permissions, username, ...session } = clubAdmin;
    return jwt.sign({ ...session, video: [fil, udgave] }, noegle(), { expiresIn: '6h' });
}
// Inde på serveren bliver adressens token til sessionen, det blev lavet af, så alle de
// almindelige tjek af et login gælder. Det gives aldrig videre til browseren.
function auth(req, res, next) {
    let session;
    try { session = jwt.verify(req.params.token, noegle()); } catch { return res.status(401).json({ error: 'Adressen gælder ikke længere' }); }
    req.headers.authorization = `Bearer ${jwt.sign(session, process.env.JWT_SECRET)}`;
    return clubAdminAuth(req, res, next);
}

module.exports = { token, auth };
