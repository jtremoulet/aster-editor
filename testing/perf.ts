import { it } from 'vitest';

/**
 * Budgets de temps des tests (partagé par core, word et ui).
 *
 * Un test chronométré protège contre une régression de **complexité** (une regex ou une
 * boucle devenue quadratique multiplie la durée par 10 ou 100), pas contre 30 % de lenteur.
 * Comparer une seule mesure à un seuil absolu casse sur une machine chargée : la CI a mesuré
 * 137 ms pour un seuil de 100, alors que le code n'avait pas bougé. `withinBudget` rend la
 * mesure robuste sans perdre le signal :
 *
 * - **meilleur de plusieurs essais** : un pic de charge ralentit un essai, pas tous ; une
 *   vraie régression les ralentit tous. Le premier essai sous le budget suffit, donc un
 *   test sain ne coûte qu'une exécution ;
 * - **budget large** : vise au moins cinq fois la durée mesurée sur un poste au calme ;
 * - **facteur de machine** : le budget est multiplié par `ASTER_PERF_FACTOR` (défaut 1, ou
 *   2 quand la variable `CI` vaut `true` ou `1` : les machines partagées sont plus lentes).
 *
 * `ASTER_PERF=off` neutralise les budgets (tests de mutation : le code instrumenté est plus
 * lent, et un budget dépassé ferait passer un mutant pour tué) ; `ASTER_PERF=report` écrit
 * chaque mesure, pour recalibrer un budget.
 */

/** Essais par défaut : le meilleur est comparé au budget. */
const DEFAULT_ATTEMPTS = 3;

const MODE = process.env['ASTER_PERF'] ?? '';

/** Vrai quand les budgets de temps ne sont pas vérifiés (`ASTER_PERF=off`). */
export const PERF_BUDGETS_OFF = MODE === 'off';

/** Multiplicateur de budget de la machine : `ASTER_PERF_FACTOR`, sinon 2 en CI, sinon 1. */
function machineFactor(): number {
  const raw = Number(process.env['ASTER_PERF_FACTOR']);
  if (Number.isFinite(raw) && raw > 0) return raw;
  const ci = process.env['CI'];
  return ci === 'true' || ci === '1' ? 2 : 1;
}

/**
 * `it` d'un test qui n'existe que pour sa mesure de charge (document de 100 pages, 4 000
 * paragraphes) : sauté quand les budgets sont neutralisés, pour ne pas le rejouer contre
 * chaque mutant.
 */
export const itPerf: typeof it.skip = PERF_BUDGETS_OFF ? it.skip : it;

/** Options de `withinBudget`. */
export interface BudgetOptions {
  /**
   * Nombre d'essais (défaut 3). Passe 1 quand `run` n'est pas rejouable à l'identique (un
   * cache se remplit au premier essai et fausserait les suivants).
   */
  readonly attempts?: number;
  /** Nom de la mesure dans le message d'échec et le rapport. */
  readonly label?: string;
}

function isPromise<T>(value: T | Promise<T>): value is Promise<T> {
  return value instanceof Promise;
}

/**
 * Exécute `run` et vérifie que son meilleur essai tient dans `budgetMs` (multiplié par le
 * facteur de machine). Rend le résultat du dernier essai, pour que le test vérifie aussi ce
 * que le code a produit. `run` doit être rejouable : même travail à chaque essai.
 */
export function withinBudget<T>(
  budgetMs: number,
  run: () => Promise<T>,
  options?: BudgetOptions,
): Promise<T>;
export function withinBudget<T>(budgetMs: number, run: () => T, options?: BudgetOptions): T;
export function withinBudget<T>(
  budgetMs: number,
  run: () => T | Promise<T>,
  options: BudgetOptions = {},
): T | Promise<T> {
  const attempts = PERF_BUDGETS_OFF ? 1 : Math.max(1, options.attempts ?? DEFAULT_ATTEMPTS);
  const allowedMs = budgetMs * machineFactor();
  const measured: number[] = [];

  /** Note un essai : `true` s'il n'en faut pas d'autre (dans le budget, ou plus d'essai). */
  const settle = (elapsedMs: number): boolean => {
    measured.push(elapsedMs);
    if (PERF_BUDGETS_OFF) return true;
    const best = Math.min(...measured);
    if (best > allowedMs && measured.length < attempts) return false;
    const label = options.label ? `${options.label} : ` : '';
    if (MODE === 'report') {
      console.warn(
        `[perf] ${label}${best.toFixed(1)} ms pour ${String(allowedMs)} ms (${String(measured.length)} essai(s))`,
      );
    }
    if (best > allowedMs) {
      throw new Error(
        `${label}budget de ${String(allowedMs)} ms dépassé : ` +
          `${measured.map((value) => value.toFixed(0)).join(', ')} ms sur ${String(attempts)} essai(s)`,
      );
    }
    return true;
  };

  const attemptAsync = async (first: Promise<T>, started: number): Promise<T> => {
    let result = await first;
    while (!settle(performance.now() - started)) {
      started = performance.now();
      result = await run();
    }
    return result;
  };

  for (;;) {
    const started = performance.now();
    const result = run();
    if (isPromise(result)) return attemptAsync(result, started);
    if (settle(performance.now() - started)) return result;
  }
}
