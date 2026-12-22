import { fireEvent } from "@testing-library/react";

/** Pastes in the text editor: jsdom does not handle typing in it as a browser does. */
export const paste = (element: HTMLElement, text: string, files: File[] = []) =>
  fireEvent.paste(element, { clipboardData: { files, types: ["text/plain"], getData: (type: string) => (type === "text/plain" ? text : "") } });
