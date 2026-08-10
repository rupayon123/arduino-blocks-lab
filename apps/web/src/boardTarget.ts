import type { BoardDefinition } from "@abl/block-schema";

export type BoardTargetSelection = {
  boardId: string;
  fqbn: string;
};

function normalizedFqbn(value: string) {
  return value.trim().toLowerCase();
}

export function boardForFqbn(fqbn: string, boards: BoardDefinition[]): BoardDefinition | undefined {
  const normalized = normalizedFqbn(fqbn);
  if (!normalized) return undefined;
  return boards.find((board) => {
    const boardFqbn = normalizedFqbn(board.fqbn);
    return boardFqbn === normalized || normalized.startsWith(`${boardFqbn}:`);
  });
}

export function fqbnForBoard(boardId: string, boards: BoardDefinition[]): string {
  return boards.find((board) => board.id === boardId)?.fqbn ?? "";
}

/**
 * Resolves a typed or detected FQBN without lying about custom targets. Known
 * catalog FQBNs move the project to the matching board; unknown FQBNs remain
 * valid upload targets while retaining the current project board definition.
 */
export function resolveBoardTarget(boardId: string, fqbn: string, boards: BoardDefinition[]): BoardTargetSelection {
  const trimmed = fqbn.trim();
  const matchingBoard = boardForFqbn(trimmed, boards);
  if (matchingBoard) {
    const fqbnWithOptions = normalizedFqbn(trimmed) !== normalizedFqbn(matchingBoard.fqbn);
    return { boardId: matchingBoard.id, fqbn: fqbnWithOptions ? trimmed : matchingBoard.fqbn };
  }

  if (trimmed) {
    return { boardId, fqbn: trimmed };
  }

  const fallbackBoard = boards.find((board) => board.id === boardId) ?? boards[0];
  return {
    boardId: fallbackBoard?.id ?? boardId,
    fqbn: fallbackBoard?.fqbn ?? ""
  };
}
