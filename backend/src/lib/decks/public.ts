import { randomBytes } from 'node:crypto';
import { config } from '../../config.js';
import type { SQLInstance } from '../../db/sql.js';

// Public decks (docs/spec-ownership-public-auth.md §4). The link carries a 128-bit random id; `public_secret` keys the
// exercise ids and the Parsons shuffle of the anonymous view (lib/public_ids.ts), like `presentations.secret` does.

/** 22 base64url characters = 128 bits. */
export const PUBLIC_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;

export const publicDeckUrl = (publicId: string): string => `${config().publicStudentUrl.replace(/\/+$/, '')}/d/${publicId}`;

const newPublicId = (): string => randomBytes(16).toString('base64url');
const newSecret = (): string => randomBytes(32).toString('hex');

export interface DeckPublicState {
  public: boolean;
  url: string | null;
}

async function stateOf(db: SQLInstance, slug: string): Promise<DeckPublicState | null> {
  const rows = await db<{ publicId: string | null; publicSince: Date | null }[]>`
    SELECT public_id AS publicId, public_since AS publicSince FROM decks WHERE slug = ${slug} AND deleted_at IS NULL
  `;
  const row = rows[0];
  if (!row) return null;
  const isPublic = row.publicSince !== null && row.publicId !== null;
  return { public: isPublic, url: isPublic ? publicDeckUrl(row.publicId!) : null };
}

/** Public on keeps an existing id and secret (and `public_since`); off clears `public_since` only. Null for an unknown deck. */
export async function setDeckPublic(db: SQLInstance, slug: string, on: boolean): Promise<DeckPublicState | null> {
  if (on) {
    await db`
      UPDATE decks SET public_id = COALESCE(public_id, ${newPublicId()}), public_secret = COALESCE(public_secret, ${newSecret()}),
                       public_since = COALESCE(public_since, ${new Date()})
      WHERE slug = ${slug} AND deleted_at IS NULL
    `;
  } else {
    await db`UPDATE decks SET public_since = NULL WHERE slug = ${slug} AND deleted_at IS NULL`;
  }
  return stateOf(db, slug);
}

/** A new link (and secret); the old one stops working at once. Does not change whether the deck is public. */
export async function rotateDeckPublic(db: SQLInstance, slug: string): Promise<DeckPublicState | null> {
  await db`UPDATE decks SET public_id = ${newPublicId()}, public_secret = ${newSecret()} WHERE slug = ${slug} AND deleted_at IS NULL`;
  return stateOf(db, slug);
}

export interface PublicDeckRef {
  id: number;
  slug: string;
  revision: number;
  publicId: string;
  secret: string;
}

/** The public deck behind a link; null for an unknown id, a private or a deleted deck. */
export async function findPublicDeck(db: SQLInstance, publicId: string): Promise<PublicDeckRef | null> {
  if (!PUBLIC_ID_PATTERN.test(publicId)) return null;
  const rows = await db<{ id: number; slug: string; revision: number; secret: string }[]>`
    SELECT id, slug, revision, public_secret AS secret FROM decks
    WHERE public_id = ${publicId} AND public_since IS NOT NULL AND public_secret IS NOT NULL AND deleted_at IS NULL
  `;
  const r = rows[0];
  return r ? { id: Number(r.id), slug: r.slug, revision: Number(r.revision), publicId, secret: r.secret } : null;
}
