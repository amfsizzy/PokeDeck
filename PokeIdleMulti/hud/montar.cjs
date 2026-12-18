// Remonta ../hud.html (o recurso embutido no exe): o CSS do mockup aprovado (o começo do hud.html atual, até o extra.css) + extra.css + body-part.html com o hud.js dentro.
// Uso: node hud/montar.cjs   (o mockup original já não está em disco; o começo do hud.html atual é a fonte do CSS dele)
const fs = require('fs'), path = require('path');
const d = __dirname, out = path.join(d, '..', 'hud.html');
const MARK = '/* PokeDeck: o que a HUD real tem a mais que o mockup */';
const cur = fs.readFileSync(out, 'utf8');
const at = cur.indexOf(MARK);
if (at < 0 || cur.indexOf(MARK, at + 1) >= 0) throw new Error('marcador do extra.css não encontrado (ou repetido) no hud.html');
const head = cur.slice(0, at).replace(/\n$/, '');
const body = fs.readFileSync(path.join(d, 'body-part.html'), 'utf8').replace('<script src="hud.js"></script>', () => '<script>\n' + fs.readFileSync(path.join(d, 'hud.js'), 'utf8').replace('@@PIX_QR@@', () => fs.readFileSync(path.join(d, 'pix-qr.svg.txt'), 'utf8').trim()) + '\n</script>');
// tokens.css e componentes.css (o sistema de design unico, marco 0.7) entram logo depois do marcador; o extra.css usa os nomes deles.
const extra = fs.readFileSync(path.join(d, 'extra.css'), 'utf8').replace(MARK, () => MARK + '\n' + fs.readFileSync(path.join(d, 'tokens.css'), 'utf8').trim() + '\n' + fs.readFileSync(path.join(d, 'componentes.css'), 'utf8').trim());
const html = (head + '\n' + extra + '\n' + body).replace(/\r\n/g, '\n'); // sempre LF, como o hud.html versionado (body-part.html pode vir CRLF no Windows)
fs.writeFileSync(out, html);
console.log('hud.html', html.length);
