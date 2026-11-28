// Serveur local (développement). En production sur Vercel, c'est api/index.js qui est utilisé.
import app from './app.js';
import { env } from './config/env.js';

app.listen(env.PORT, () => {
  console.log(`API prête sur http://localhost:${env.PORT}/api/v1/health`);
});
