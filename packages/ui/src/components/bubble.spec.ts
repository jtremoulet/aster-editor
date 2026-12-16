import type { ComputePositionReturn } from '@floating-ui/dom';
import { computePosition, flip, hide, shift } from '@floating-ui/dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockEditor, type MockEditor } from '../testing/mock-editor.js';
import { BUBBLE_OUT_OF_VIEW_CLASS, createBubble, virtualReference, type Bubble } from './bubble.js';

// jsdom ne met rien en page : `computePosition` y renverrait toujours la même position et jamais
// `referenceHidden`. Le module est donc simulé, et chaque test dicte le résultat du placement.
vi.mock('@floating-ui/dom', () => ({
  computePosition: vi.fn(),
  flip: vi.fn((options: unknown) => ({ name: 'flip', options })),
  hide: vi.fn((options: unknown) => ({ name: 'hide', options })),
  offset: vi.fn((options: unknown) => ({ name: 'offset', options })),
  shift: vi.fn((options: unknown) => ({ name: 'shift', options })),
}));

describe('createBubble', () => {
  let editor: MockEditor;
  let host: HTMLElement;
  let bubble: Bubble;
  let visible: boolean;

  /** Place le prochain calcul de position, et dit si la référence est hors de vue. */
  const placeAt = (x: number, y: number, referenceHidden = false): void => {
    vi.mocked(computePosition).mockResolvedValue({
      x,
      y,
      middlewareData: { hide: { referenceHidden } },
    } as unknown as ComputePositionReturn);
  };

  const open = async (): Promise<void> => {
    visible = true;
    bubble.update();
    await bubble.reposition();
  };

  beforeEach(() => {
    vi.clearAllMocks();
    placeAt(120, 80);
    visible = false;
    editor = createMockEditor();
    host = document.createElement('div');
    document.body.append(host);
    host.append(editor.element);
    bubble = createBubble(editor, {
      className: 'aster-test-bubble',
      label: () => 'Test',
      placement: 'top-end',
      shouldShow: () => visible,
      reference: () => virtualReference(() => new DOMRect(0, 0, 10, 10)),
      key: () => 'key',
      render: () => undefined,
    });
  });

  afterEach(() => {
    bubble.destroy();
    host.remove();
  });

  it('borne la bulle à la zone de l’éditeur, pas seulement au viewport', async () => {
    await open();

    // Une bulle en `position: fixed` n'est clippée par aucun ancêtre : sans cette borne, elle suit
    // sa référence au-delà d'un éditeur à hauteur contrainte et se pose sur la page qui l'accueille.
    expect(vi.mocked(flip)).toHaveBeenCalledWith(
      expect.objectContaining({ boundary: editor.element }),
    );
    expect(vi.mocked(shift)).toHaveBeenCalledWith(
      expect.objectContaining({ boundary: editor.element, crossAxis: true }),
    );
    expect(vi.mocked(hide)).toHaveBeenCalledWith({
      strategy: 'referenceHidden',
      boundary: editor.element,
    });
  });

  it('efface la bulle quand sa référence a défilé hors de l’éditeur, et la rend au retour', async () => {
    await open();
    expect(bubble.element.classList.contains(BUBBLE_OUT_OF_VIEW_CLASS)).toBe(false);

    placeAt(120, 80, true);
    await bubble.reposition();

    // Effacée sans être fermée : une saisie en cours dans une bulle survit au défilement.
    expect(bubble.element.classList.contains(BUBBLE_OUT_OF_VIEW_CLASS)).toBe(true);
    expect(bubble.isOpen()).toBe(true);

    placeAt(120, 80, false);
    await bubble.reposition();

    expect(bubble.element.classList.contains(BUBBLE_OUT_OF_VIEW_CLASS)).toBe(false);
  });

  it('ignore un calcul de position périmé', async () => {
    await open();
    let acheveLePremier = (): void => undefined;
    vi.mocked(computePosition).mockImplementationOnce(
      () =>
        new Promise((resolve): void => {
          acheveLePremier = (): void =>
            resolve({
              x: 0,
              y: 0,
              middlewareData: { hide: { referenceHidden: true } },
            } as unknown as ComputePositionReturn);
        }),
    );
    const perime = bubble.reposition();

    placeAt(120, 80, false);
    await bubble.reposition();
    acheveLePremier();
    await perime;

    // Le premier calcul se résout en dernier : il ne doit pas effacer une bulle revenue en vue.
    expect(bubble.element.classList.contains(BUBBLE_OUT_OF_VIEW_CLASS)).toBe(false);
  });

  it('ne rouvre jamais une bulle encore marquée hors de vue', async () => {
    await open();
    placeAt(120, 80, true);
    await bubble.reposition();

    visible = false;
    bubble.update();

    expect(bubble.isOpen()).toBe(false);
    expect(bubble.element.classList.contains(BUBBLE_OUT_OF_VIEW_CLASS)).toBe(false);
  });
});
