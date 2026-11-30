import { createHmac } from 'node:crypto';

// What students see of exercise ids, shuffles and deck versions is keyed with the presentation's secret:
// the internal values are derived from the content (solution included), so they would be an oracle.
const mac = (secret: string, label: string, value: string): Buffer => createHmac('sha256', secret).update(`${label}:${value}`).digest();

export const publicExerciseId = (secret: string, internalId: string): string => mac(secret, 'id', internalId).toString('hex').slice(0, 16);

/** First 32 bits, unsigned: the seed of the Parsons shuffle. */
export const exerciseSeed = (secret: string, internalId: string): number => mac(secret, 'seed', internalId).readUInt32BE(0);

export const publicDeckVersion = (secret: string, version: string): string => mac(secret, 'version', version).toString('hex').slice(0, 16);
