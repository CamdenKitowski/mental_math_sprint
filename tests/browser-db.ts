/** A stand-in for the browser's IndexedDB, so storage code runs under Node. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach } from "node:test";

const globals = globalThis as { indexedDB?: unknown };

/** Gives every test in the file its own empty database. */
export function freshBrowserDatabaseEachTest(): void {
  const reset = () => {
    globals.indexedDB = new IDBFactory();
  };
  beforeEach(reset);
  afterEach(reset);
}

/** Makes the rest of the test run as a browser with no IndexedDB at all. */
export function removeBrowserDatabase(): void {
  delete globals.indexedDB;
}
