import { ISODate, noonOf, today } from '../domain/dates';

/** Epoch ms for a picked date: the current moment when it's today, otherwise noon that day. */
export function atFor(date: ISODate): number {
  return date === today() ? Date.now() : noonOf(date);
}
