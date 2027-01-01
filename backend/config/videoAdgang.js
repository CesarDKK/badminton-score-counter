// Afspilleren i browseren kan ikke sende et login med. Den får i stedet en adresse med et token, der
// kun gælder den ene video, og kun nogle timer. Det er underskrevet med sin egen nøgle, så det
// ikke kan bruges som login. Hver gang der hentes, tjekkes adgangen forfra, som ved alle andre kald.
const jwt = require('jsonwebtoken');
const { lavClubAdminAuth } = require('../middleware/clubAdminAuth');

const noegle = () => `${process.env.JWT_SECRET}:dokument-video`;

function token(clubAdmin, fil, udgave) {
    const { iat, exp, permissions, username, ...session } = clubAdmin;
    return jwt.sign({ ...session, video: [fil, udgave] }, noegle(), { expiresIn: '6h' });
}
const auth = lavClubAdminAuth({}, { hentToken: (req) => req.params.token, noegle });

module.exports = { token, auth };
