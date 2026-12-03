// Point d'entrée Deno (Supabase Edge Functions). Toute la logique est dans handler.ts.
// Déployée avec verify_jwt = false : l'autorisation est vérifiée par la base
// (claim_due_alerts n'est exécutable que par service_role), voir handler.ts.
import { handleRequest } from './handler.ts';

// @ts-ignore Deno est fourni par l'environnement d'exécution Supabase
Deno.serve((req: Request) => handleRequest(req, { env: (k: string) => Deno.env.get(k), fetch }));
