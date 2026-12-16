import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SectionLayout } from '../api/index.js';
import {
  createDomHeaderFooterMeasure,
  pushPageMetrics,
  type HeaderFooterMeasure,
} from './page-view-push.js';
import { displayedPageMetrics, resolvePageMetrics } from './page-view.js';

/**
 * Mesure factice : la hauteur en mm est écrite dans le texte (`<p>h=30</p>`), qui traverse
 * l'assainissement (un attribut `data-*` serait retiré).
 */
const fakeMeasure: HeaderFooterMeasure = (_kind, html) => Number(/h=([\d.]+)/.exec(html)?.[1] ?? 0);

const html = (heightMm: number): { html: string } => ({ html: `<p>h=${heightMm}</p>` });

describe('pushPageMetrics', () => {
  const metrics = resolvePageMetrics({}); // A4, marges 25,4 mm, en-tête et pied à 12,7 mm

  it('ne change rien sans en-tête ni pied, ou quand ils tiennent dans la marge', () => {
    expect(pushPageMetrics(metrics, {}, fakeMeasure)).toBe(metrics);
    const section: SectionLayout = {
      headers: { default: html(12.7) },
      footers: { default: html(5) },
    };
    expect(pushPageMetrics(metrics, section, fakeMeasure)).toBe(metrics);
  });

  it('un en-tête plus haut que la marge pousse le corps : marge haute = distance + hauteur', () => {
    const pushed = pushPageMetrics(metrics, { headers: { default: html(30) } }, fakeMeasure);
    expect(pushed.marginTopMm).toBeCloseTo(42.7);
    expect(pushed.marginBottomMm).toBe(metrics.marginBottomMm);
    expect(pushed.marginHeaderMm).toBe(metrics.marginHeaderMm);
  });

  it('même règle pour le pied et la marge basse', () => {
    const pushed = pushPageMetrics(metrics, { footers: { default: html(20) } }, fakeMeasure);
    expect(pushed.marginBottomMm).toBeCloseTo(32.7);
    expect(pushed.marginTopMm).toBe(metrics.marginTopMm);
  });

  it('cas Word du retour n° 4 : marge haute égale à la distance d’en-tête, une ligne d’en-tête', () => {
    const tight = resolvePageMetrics({ page: { margins: { topMm: 12.7, headerMm: 12.49 } } });
    const pushed = pushPageMetrics(tight, { headers: { default: html(4.5) } }, fakeMeasure);
    expect(pushed.marginTopMm).toBeCloseTo(16.99);
  });

  it('prend la plus haute des variantes ; first ne compte que si la section est titlePage', () => {
    const headers = { default: html(10), first: html(40), even: html(20) };
    expect(pushPageMetrics(metrics, { headers }, fakeMeasure).marginTopMm).toBeCloseTo(32.7);
    expect(
      pushPageMetrics(metrics, { headers, titlePage: true }, fakeMeasure).marginTopMm,
    ).toBeCloseTo(52.7);
  });

  it('borne la marge poussée à 40 % de la hauteur de page, sans jamais la réduire', () => {
    const pushed = pushPageMetrics(metrics, { headers: { default: html(500) } }, fakeMeasure);
    expect(pushed.marginTopMm).toBeCloseTo(297 * 0.4);
    const huge = resolvePageMetrics({ page: { margins: { topMm: 150 } } });
    expect(
      pushPageMetrics(huge, { headers: { default: html(500) } }, fakeMeasure).marginTopMm,
    ).toBe(150);
  });

  it('mesure à la largeur utile de la page et ignore une mesure non finie', () => {
    const measure = vi.fn<HeaderFooterMeasure>(() => Number.NaN);
    expect(pushPageMetrics(metrics, { headers: { default: html(1) } }, measure)).toBe(metrics);
    expect(measure).toHaveBeenCalledWith('headers', expect.any(String), 210 - 2 * 25.4);
  });
});

describe('mesure dans le DOM', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const classNames = { headers: 'aster-page-header', footers: 'aster-page-footer' };

  afterEach(() => {
    vi.restoreAllMocks();
    host.replaceChildren();
  });

  it('pose un témoin invisible à la bonne largeur, le retire, et garde la mesure en cache', () => {
    const probes: HTMLElement[] = [];
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        probes.push(this);
        expect(this.parentElement).toBe(host);
        return new DOMRect(0, 0, 600, 96);
      });
    const measure = createDomHeaderFooterMeasure(host, classNames);
    // 96 px = 25,4 mm.
    expect(measure('headers', '<p>En-tête</p>', 159.2)).toBeCloseTo(25.4);
    const probe = probes[0];
    expect(probe?.className).toBe('aster-page-header');
    expect(probe?.style.width).toBe('159.2mm');
    expect(probe?.style.visibility).toBe('hidden');
    expect(probe?.getAttribute('aria-hidden')).toBe('true');
    expect(probe?.style.maxHeight).toBe('none');
    expect(host.childElementCount).toBe(0);
    expect(measure('headers', '<p>En-tête</p>', 159.2)).toBeCloseTo(25.4);
    expect(rect).toHaveBeenCalledTimes(1);
    measure('footers', '<p>En-tête</p>', 159.2);
    expect(rect).toHaveBeenCalledTimes(2);
  });

  it('quand toutes les images ont fini de charger, le même témoin est remesuré et l’appelant prévenu une fois', () => {
    const images: HTMLImageElement[] = [];
    let height = 10;
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (images.length === 0) images.push(...Array.from(this.querySelectorAll('img')));
        return new DOMRect(0, 0, 600, height);
      });
    const onInvalidate = vi.fn();
    const other = document.createElement('div');
    document.body.append(other);
    const measure = createDomHeaderFooterMeasure(other, classNames, onInvalidate);
    const markup = '<p><img src="a.png"><img src="b.png"></p>';
    const before = measure('headers', markup, 100);
    expect(images.length).toBe(2);
    // Le logo a chargé : l'en-tête est plus haut.
    height = 96;
    images[0]?.dispatchEvent(new Event('load'));
    expect(onInvalidate).not.toHaveBeenCalled();
    images[1]?.dispatchEvent(new Event('error'));
    expect(onInvalidate).toHaveBeenCalledTimes(1);
    // La nouvelle hauteur est en cache : pas de nouveau témoin, pas de boucle.
    const calls = rect.mock.calls.length;
    expect(measure('headers', markup, 100)).toBeCloseTo(25.4);
    expect(measure('headers', markup, 100)).toBeGreaterThan(before);
    expect(rect.mock.calls.length).toBe(calls);
    expect(other.childElementCount).toBe(0);
    other.remove();
  });

  /** Mesure montée sur un hôte neuf (cache vide), dont la hauteur rendue est pilotée par le test. */
  function harness(onInvalidate?: () => void) {
    const state = { heightPx: 96, probes: [] as HTMLElement[] };
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        state.probes.push(this);
        return new DOMRect(0, 0, 600, state.heightPx);
      });
    const target = document.createElement('div');
    const measure = createDomHeaderFooterMeasure(target, classNames, onInvalidate);
    /** Images du premier témoin : ce sont elles qui reçoivent `load` et `error`. */
    const images = (): HTMLImageElement[] =>
      Array.from(state.probes[0]?.querySelectorAll('img') ?? []);
    return { state, rect, target, measure, images };
  }

  it('la police, le corps et l’interligne de l’hôte font partie de la clé du cache', () => {
    const { rect, target, measure } = harness();
    measure('headers', '<p>x</p>', 100);
    measure('headers', '<p>x</p>', 100);
    expect(rect).toHaveBeenCalledTimes(1);
    // Un corps plus grand change la hauteur d'un même HTML : la mesure connue ne vaut plus.
    target.style.setProperty('--aster-page-font-size', '14pt');
    measure('headers', '<p>x</p>', 100);
    expect(rect).toHaveBeenCalledTimes(2);
    target.style.setProperty('--aster-page-font-family', 'Georgia');
    measure('headers', '<p>x</p>', 100);
    expect(rect).toHaveBeenCalledTimes(3);
    target.style.setProperty('--aster-page-default-line-height', '2');
    measure('headers', '<p>x</p>', 100);
    measure('headers', '<p>x</p>', 100);
    expect(rect).toHaveBeenCalledTimes(4);
  });

  it('le cache d’un hôte repart de zéro à la 201e mesure, pas avant', () => {
    const { rect, measure } = harness();
    for (let index = 0; index < 200; index += 1) measure('headers', `<p>${index}</p>`, 100);
    expect(rect).toHaveBeenCalledTimes(200);
    // 200 entrées : tout est encore connu, la première comme la dernière.
    measure('headers', '<p>0</p>', 100);
    measure('headers', '<p>199</p>', 100);
    expect(rect).toHaveBeenCalledTimes(200);
    // La 201e vide le cache avant de s'y ranger : les anciennes sont remesurées, pas elle.
    measure('headers', '<p>200</p>', 100);
    expect(rect).toHaveBeenCalledTimes(201);
    measure('headers', '<p>200</p>', 100);
    expect(rect).toHaveBeenCalledTimes(201);
    measure('headers', '<p>0</p>', 100);
    expect(rect).toHaveBeenCalledTimes(202);
  });

  it('une image déjà chargée (ou sans source) n’est pas attendue : son événement ne remesure rien', () => {
    const onInvalidate = vi.fn();
    const { state, rect, measure, images } = harness(onInvalidate);
    measure('headers', '<p><img></p>', 100);
    expect(images()).toHaveLength(1);
    expect(images()[0]?.complete).toBe(true);
    state.heightPx = 192;
    images()[0]?.dispatchEvent(new Event('load'));
    images()[0]?.dispatchEvent(new Event('error'));
    expect(rect).toHaveBeenCalledTimes(1);
    expect(onInvalidate).not.toHaveBeenCalled();
  });

  it('images chargées sans changement de hauteur : remesuré, mais l’appelant n’est pas prévenu', () => {
    const onInvalidate = vi.fn();
    const { rect, measure, images } = harness(onInvalidate);
    measure('headers', '<p><img src="a.png"></p>', 100);
    images()[0]?.dispatchEvent(new Event('load'));
    expect(rect).toHaveBeenCalledTimes(2);
    expect(onInvalidate).not.toHaveBeenCalled();
  });

  it('images chargées pendant que l’hôte est masqué (hauteur 0) : la mesure connue est gardée', () => {
    const onInvalidate = vi.fn();
    const { state, rect, measure, images } = harness(onInvalidate);
    expect(measure('headers', '<p><img src="a.png"></p>', 100)).toBeCloseTo(25.4);
    state.heightPx = 0;
    images()[0]?.dispatchEvent(new Event('load'));
    expect(rect).toHaveBeenCalledTimes(2);
    expect(onInvalidate).not.toHaveBeenCalled();
    // Le cache n'a pas été écrasé par 0 : pas de nouveau témoin, la hauteur d'avant.
    expect(measure('headers', '<p><img src="a.png"></p>', 100)).toBeCloseTo(25.4);
    expect(rect).toHaveBeenCalledTimes(2);
  });

  it.each(['load', 'error'])(
    'un second « %s » de la même image ne remesure pas une deuxième fois',
    (type) => {
      const onInvalidate = vi.fn();
      const { state, rect, measure, images } = harness(onInvalidate);
      measure('headers', '<p><img src="a.png"></p>', 100);
      state.heightPx = 192;
      images()[0]?.dispatchEvent(new Event(type));
      expect(onInvalidate).toHaveBeenCalledTimes(1);
      state.heightPx = 288;
      images()[0]?.dispatchEvent(new Event(type));
      expect(rect).toHaveBeenCalledTimes(2);
      expect(onInvalidate).toHaveBeenCalledTimes(1);
    },
  );

  it('sans rappel onInvalidate, la remesure après chargement retient la hauteur sans erreur', () => {
    const errors = vi.fn();
    window.addEventListener('error', errors);
    const { state, rect, measure, images } = harness();
    measure('headers', '<p><img src="a.png"></p>', 100);
    state.heightPx = 192;
    images()[0]?.dispatchEvent(new Event('load'));
    window.removeEventListener('error', errors);
    expect(errors).not.toHaveBeenCalled();
    expect(measure('headers', '<p><img src="a.png"></p>', 100)).toBeCloseTo(50.8);
    expect(rect).toHaveBeenCalledTimes(2);
  });

  it('une hauteur nulle (hôte masqué) n’est pas mise en cache : la demande suivante remesure', () => {
    let height = 0;
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(() => new DOMRect(0, 0, 600, height));
    const hidden = document.createElement('div');
    const measure = createDomHeaderFooterMeasure(hidden, classNames);
    expect(measure('headers', '<p>x</p>', 100)).toBe(0);
    height = 48;
    expect(measure('headers', '<p>x</p>', 100)).toBeCloseTo(12.7);
    expect(rect).toHaveBeenCalledTimes(2);
  });

  it('displayedPageMetrics : sans moteur de rendu (hauteur 0), sans hôte ou sans en-têtes affichés, les marges du document', () => {
    const section: SectionLayout = { headers: { default: { html: '<p>a</p><p>b</p><p>c</p>' } } };
    const expected = resolvePageMetrics(section);
    expect(displayedPageMetrics(host, section, {})).toEqual(expected);
    expect(displayedPageMetrics(null, section, {})).toEqual(expected);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 600, 200),
    );
    expect(displayedPageMetrics(host, section, { showHeadersFooters: false })).toEqual(expected);
    const fresh = document.createElement('div');
    expect(displayedPageMetrics(fresh, section, {}).marginTopMm).toBeGreaterThan(
      expected.marginTopMm,
    );
  });
});
