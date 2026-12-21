// Fejltekst til brugeren. Vores egne fejl (new Error('Linket mangler …')) er
// skrevet til at blive læst. Fejl fra databasen, netværket og Node er ikke:
// de kan røbe tabelnavne, stier og adresser, og siger ikke brugeren noget.
// De skrives i serverens log i stedet.
function brugerTekst(err, standard) {
    const egen = err && err.constructor === Error && err.name === 'Error'
        && !err.code && !err.errno && !err.cause && !err.sqlMessage && err.message;
    return egen ? err.message : standard;
}
module.exports = { brugerTekst };
