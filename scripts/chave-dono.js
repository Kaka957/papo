'use strict';
// Gera o hash da senha do dono. Uso:  npm run chave-dono -- MinhaSenhaSecreta
// 1) Guarde a senha só com você. 2) Gere o instalador com PAPO_ADMIN_KEY_HASH=<hash impresso>.
// 3) Para abrir o app instalado com o menu do dono:  set PAPO_ADMIN_KEY=MinhaSenhaSecreta  e depois abra o Papo.exe.
const crypto = require('node:crypto');
const senha = process.argv[2];
if (!senha || senha.length < 12) {
  console.error('Uso: npm run chave-dono -- SUA_SENHA   (use 12 caracteres ou mais, com letras e números)');
  process.exit(1);
}
console.log(crypto.createHash('sha256').update(senha, 'utf8').digest('hex'));
