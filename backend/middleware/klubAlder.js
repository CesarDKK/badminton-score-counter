// Slettes en klub, og oprettes der en ny på samme adresse, må den gamle klubs
// sessioner ikke virke i den nye. Tokenet bærer kun adressen (clubSubdomain) og
// et løbenummer (tokenId, id), og den nye klubs numre begynder forfra ved 1 — så
// et gammelt TV- eller tablet-login kunne passe på den nye klubs første link.
// Sessioner fra før klubben blev oprettet (clubs.created_at) gælder derfor ikke.
function fraFoerKlubben(req, decoded) {
    if (!req.klubOprettet || !decoded || !decoded.clubSubdomain) return false;
    return !(typeof decoded.iat === 'number' && decoded.iat >= Math.floor(Number(req.klubOprettet)));
}
const GAMMEL_KLUB = { error: 'Adgangen hører til en klub, der er slettet — log ind igen eller åbn det nye adgangslink', authRequired: true, sessionEnded: true };

module.exports = { fraFoerKlubben, GAMMEL_KLUB };
