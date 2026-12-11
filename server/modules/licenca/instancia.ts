// Instância única da licença para o servidor local. Configurada por ambiente pelo Electron:
// MARKETPDV_LICENSE=required liga a exigência; MARKETPDV_LICENSE_KEY traz a chave pública (JWK).
// Sem isso (desenvolvimento, testes) a licença fica em modo livre.
import { resolve } from 'node:path';
import { createLicense, type License } from './licenca.ts';

let instance: License | null = null;

export function getLicense(): License {
  if (!instance) {
    const required = process.env.MARKETPDV_LICENSE === 'required';
    instance = createLicense({
      dir: resolve(process.env.MARKETPDV_DATA || 'data'),
      required,
      key: required ? JSON.parse(process.env.MARKETPDV_LICENSE_KEY || 'null') ?? undefined : undefined,
      trialDays: Number(process.env.MARKETPDV_TRIAL_DAYS || 15),
    });
  }
  return instance;
}

/** Só para testes. */
export function setLicense(l: License | null) {
  instance = l;
}
