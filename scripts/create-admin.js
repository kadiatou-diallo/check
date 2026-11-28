// Création du PREMIER administrateur (administrateur principal). Aucune inscription publique n'existe.
// Usage :  npm run create-admin
//     ou   npm run create-admin -- --email=admin@exemple.com --firstName=Awa --lastName=Diop
//          (mot de passe via ADMIN_PASSWORD ou saisie masquée)
import readline from 'node:readline';
import { prisma } from '../src/lib/prisma.js';
import { hashPassword } from '../src/lib/security.js';
import { email as emailSchema, passwordSchema } from '../src/lib/schemas.js';

const args = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')));

function ask(question, { hidden = false } = {}) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) {
    rl._writeToOutput = (s) => {
      if (s.includes(question)) rl.output.write(s);
      else rl.output.write(s.replace(/[^\r\n]/g, '*'));
    };
  }
  return new Promise((resolve) =>
    rl.question(question, (a) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(a.trim());
    }),
  );
}

try {
  const existing = await prisma.user.findFirst({ where: { isPrimary: true } });
  if (existing) {
    console.error(`Un administrateur principal existe déjà (${existing.email}). Créez les autres comptes depuis l'application.`);
    process.exit(1);
  }

  const email = emailSchema.parse(args.email ?? (await ask('E-mail : ')));
  const firstName = args.firstName ?? (await ask('Prénom : '));
  const lastName = args.lastName ?? (await ask('Nom : '));
  const password = passwordSchema.parse(process.env.ADMIN_PASSWORD ?? (await ask('Mot de passe (10+ car., maj, min, chiffre) : ', { hidden: true })));
  if (!firstName || !lastName) throw new Error('Prénom et nom requis');

  const user = await prisma.user.create({
    data: { email, firstName, lastName, role: 'ADMINISTRATEUR', isPrimary: true, passwordHash: await hashPassword(password) },
  });
  await prisma.activityLog.create({ data: { userId: user.id, action: 'USER_CREATED', entity: 'User', entityId: user.id, details: { email, role: 'ADMINISTRATEUR', primary: true, via: 'script' } } });
  console.log(`✔ Administrateur principal créé : ${user.email}`);
} catch (e) {
  console.error('✖', e?.issues ? e.issues.map((i) => i.message).join(' ; ') : e.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
