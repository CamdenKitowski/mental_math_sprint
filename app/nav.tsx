"use client";

import { createContext, useContext } from "react";

/** The five places in the top bar. A round, a quiz and their results belong to one of them. */
export type RouteId = "sprint" | "scores" | "missed" | "eighty" | "dashboard";

export interface Nav {
  route: RouteId;
  navigate: (route: RouteId) => void;
}

/** The default suits a screen rendered outside the app shell. */
export const NavContext = createContext<Nav>({ route: "sprint", navigate: () => {} });

export function useNav(): Nav {
  return useContext(NavContext);
}
