type InertSnapshot = {
  element: HTMLElement;
  wasInert: boolean;
};

/** Makes every branch outside the modal layer non-interactive until restored. */
export function isolateModalBackground(modalLayer: HTMLElement | null) {
  if (!modalLayer) return () => undefined;

  const snapshots: InertSnapshot[] = [];
  let activeBranch: HTMLElement = modalLayer;
  while (activeBranch.parentElement) {
    const parent = activeBranch.parentElement;
    for (const sibling of Array.from(parent.children)) {
      if (!(sibling instanceof HTMLElement) || sibling === activeBranch) continue;
      snapshots.push({ element: sibling, wasInert: sibling.hasAttribute("inert") });
      sibling.setAttribute("inert", "");
    }
    activeBranch = parent;
    if (parent === document.body) break;
  }

  return () => {
    for (const { element, wasInert } of snapshots) {
      if (!wasInert) element.removeAttribute("inert");
    }
  };
}
