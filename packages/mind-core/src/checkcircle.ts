/**
 * The circle that marks an item done or picked, in every app of the suite, on a computer and a phone alike (the owner,
 * 2026-12-30: "16 everywhere").
 *
 * checkcircle.json beside this file is the ONLY place its look is written, in CSS px at the usual text setting: across,
 * its outline, the box its tick is drawn in, and the tick itself (a path and its stroke in a 12 by 12 view box). CalMind,
 * MealMind and PlanMind read it here. TaskMind's page is seancheren-site's, which has a copy of the JSON
 * (tools/shared-files.json, external) and draws every circle from it. Change the size there and nowhere else: an app
 * keeps only where its circle stands.
 */
import look from './checkcircle.json';

export type CheckCircle = { size: number; ring: number; tick: number };

/** The suite's drawn check, in a 12 by 12 view box, and how thick a circle draws it. */
export const CHECK_PATH = look.path;
export const CIRCLE_STROKE = look.stroke;

/**
 * The circle at a text setting (`grown`: 1 is the usual one). It stops growing at `most`, 28 unless its place is smaller,
 * and its outline keeps its width.
 */
export function checkCircle(grown = 1, most = 28): CheckCircle {
  const size = Math.min(Math.round(look.size * grown), most);
  return { size, ring: look.ring, tick: Math.round((size * look.tick) / look.size) };
}

/**
 * How far a mark centred in a row is moved to stand at the middle of the capitals beside it, for words drawn at `text` px.
 * In a browser: by the font's own measure, and up to a pixel more as a baseline lands on whole pixels. On iOS, which sets
 * the capitals higher in the line: 0.08 of the size (simulator screenshots, 2026-12-23).
 */
export const capitalsRaise = (text: number, ios: boolean): number => (ios ? -0.08 * text : -(0.4 + 0.018 * text));
