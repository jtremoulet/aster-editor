import { basename } from 'node:path';

// Config StrykerJS commune aux paquets vanilla (core, word, ui). Chaque paquet a son
// `stryker.config.mjs` d'une ligne et se lance depuis son dossier : `npm run test:mutation
// -w packages/core`. Voir docs/STRATEGIE_TESTS.md, section « Tests de mutation ».

// Les tests chronométrés ne jugent pas un mutant : le code instrumenté est plus lent et un
// budget de temps dépassé ferait passer un mutant pour tué. `testing/perf.ts` lit cette
// variable (héritée par les processus de test de Stryker) : les `itPerf` sont sautés et
// `withinBudget` ne compare plus rien.
process.env.ASTER_PERF = 'off';

/** Nom du paquet courant (`core`, `word`, `ui`) : Stryker se lance depuis son dossier. */
const PACKAGE = basename(process.cwd());

/**
 * Config Stryker d'un paquet.
 *
 * Le bac à sable est créé dans `<racine>/.stryker-tmp-<paquet>/sandbox-…` (un dossier par
 * paquet : deux passages peuvent tourner en même temps), à la même profondeur que
 * `packages/<paquet>` : les chemins relatifs vers la racine (`../../vitest.shared.ts`,
 * `../../tsconfig.base.json`, `testing/perf.ts`, `fixtures/`) restent justes sans rien
 * copier. Ne déplace pas `tempDirName` sans revoir ces chemins.
 *
 * @param {Partial<import('@stryker-mutator/api/core').PartialStrykerOptions>} [overrides]
 * @returns {import('@stryker-mutator/api/core').PartialStrykerOptions}
 */
export function asterStrykerConfig(overrides = {}) {
  return {
    testRunner: 'vitest',
    plugins: ['@stryker-mutator/vitest-runner'],
    // Même périmètre que la couverture (`vitest.shared.ts`) : pas les specs, pas les
    // utilitaires de test, pas les barils ni le contrat de types.
    mutate: [
      'src/**/*.ts',
      '!src/**/*.spec.ts',
      '!src/testing/**',
      '!src/**/index.ts',
      '!src/api/**',
      '!src/**/*.d.ts',
    ],
    tempDirName: `../../.stryker-tmp-${PACKAGE}`,
    // Stryker réécrit d'office les chemins relatifs du tsconfig comme si le bac à sable était
    // deux niveaux plus bas que le paquet. Il est ici à la même profondeur : on lui désigne
    // un fichier absent pour qu'il ne réécrive rien.
    tsconfigFile: 'tsconfig.stryker-untouched.json',
    // Incrémental : seuls les mutants des fichiers (ou des tests) modifiés sont rejoués.
    incremental: true,
    incrementalFile: 'reports/mutation/incremental.json',
    reporters: ['html', 'json', 'clear-text', 'progress'],
    htmlReporter: { fileName: 'reports/mutation/index.html' },
    jsonReporter: { fileName: 'reports/mutation/mutation.json' },
    clearTextReporter: { logTests: false, reportScoreTable: true },
    // Un mutant n'est confronté qu'aux tests qui exécutent sa ligne.
    coverageAnalysis: 'perTest',
    // Les mutants de code exécuté une seule fois au chargement du module (constantes,
    // tables) obligent à relancer toute la suite pour chacun : ignorés, comptés à part.
    ignoreStatic: true,
    // Indicatif : aucun seuil bloquant tant que le score de départ n'est pas relevé partout.
    thresholds: { high: 85, low: 70, break: null },
    ...overrides,
  };
}
