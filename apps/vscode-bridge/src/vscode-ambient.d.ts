declare module 'vscode' {
  export interface Disposable {
    dispose(): any;
  }

  export interface Uri {
    readonly scheme: string;
    readonly path: string;
    readonly fsPath: string;
    toString(skipEncoding?: boolean): string;
    with(change: { scheme?: string; path?: string; query?: string }): Uri;
  }

  export namespace Uri {
    export function file(path: string): Uri;
    export function parse(value: string): Uri;
    export function from(components: { scheme: string; authority?: string; path?: string; query?: string }): Uri;
  }

  export class Position {
    readonly line: number;
    readonly character: number;
    constructor(line: number, character: number);
  }

  export class Range {
    readonly start: Position;
    readonly end: Position;
    readonly isEmpty: boolean;
    constructor(start: Position, end: Position);
  }

  export interface Selection extends Range {
    readonly active: Position;
    readonly anchor: Position;
  }

  export interface TextLine {
    readonly lineNumber: number;
    readonly text: string;
    readonly range: Range;
  }

  export interface TextDocument {
    readonly uri: Uri;
    readonly fileName: string;
    readonly languageId: string;
    readonly lineCount: number;
    readonly isDirty: boolean;
    readonly isUntitled: boolean;
    getText(range?: Range): string;
    lineAt(line: number): TextLine;
    save(): PromiseLike<boolean>;
  }

  export enum TextEditorRevealType {
    Default = 0,
    InCenter = 1,
    InCenterIfOutsideViewport = 2,
    AtTop = 3
  }

  export interface TextEditorDecorationType extends Disposable {}

  export interface TextEditor {
    readonly document: TextDocument;
    readonly selection: Selection;
    readonly visibleRanges: readonly Range[];
    revealRange(range: Range, revealType?: TextEditorRevealType): void;
    setDecorations(decorationType: TextEditorDecorationType, rangesOrOptions: readonly Range[]): void;
  }

  export enum DiagnosticSeverity {
    Error = 0,
    Warning = 1,
    Information = 2,
    Hint = 3
  }

  export interface Diagnostic {
    readonly range: Range;
    readonly message: string;
    readonly severity: DiagnosticSeverity;
    readonly source?: string;
    readonly code?: string | number | { value: string | number };
  }

  export interface WorkspaceFolder {
    readonly uri: Uri;
    readonly name: string;
    readonly index: number;
  }

  export interface TabInputText {
    readonly uri: Uri;
  }

  export interface Tab {
    readonly label: string;
    readonly isActive: boolean;
    readonly isDirty: boolean;
    readonly input: unknown;
  }

  export interface TabGroup {
    readonly isActive: boolean;
    readonly tabs: readonly Tab[];
  }

  export interface StatusBarItem extends Disposable {
    text: string;
    tooltip?: string;
    command?: string;
    show(): void;
    hide(): void;
  }

  export enum StatusBarAlignment {
    Left = 1,
    Right = 2
  }

  export class WorkspaceEdit {
    replace(uri: Uri, range: Range, newText: string): void;
    insert(uri: Uri, position: Position, newText: string): void;
  }

  export function createPosition(line: number, character: number): Position;

  export interface ExtensionContext {
    readonly subscriptions: Disposable[];
    readonly extensionPath: string;
  }

  export namespace workspace {
    export const workspaceFolders: readonly WorkspaceFolder[] | undefined;
    export const textDocuments: readonly TextDocument[];
    export function getConfiguration(section?: string): { get<T>(key: string, defaultValue?: T): T };
    export function openTextDocument(uri: Uri): PromiseLike<TextDocument>;
    export function applyEdit(edit: WorkspaceEdit): PromiseLike<boolean>;
    export function registerTextDocumentContentProvider(
      scheme: string,
      provider: { provideTextDocumentContent(uri: Uri): string }
    ): Disposable;
    export function onDidChangeWorkspaceFolders(listener: () => any): Disposable;
    export function onDidOpenTextDocument(listener: (doc: TextDocument) => any): Disposable;
    export function onDidCloseTextDocument(listener: (doc: TextDocument) => any): Disposable;
    export const fs: {
      writeFile(uri: Uri, content: Uint8Array): PromiseLike<void>;
    };
  }

  export namespace window {
    export const activeTextEditor: TextEditor | undefined;
    export const visibleTextEditors: readonly TextEditor[];
    export const tabGroups: { readonly all: readonly TabGroup[] };
    export function createStatusBarItem(alignment?: StatusBarAlignment, priority?: number): StatusBarItem;
    export function showInformationMessage(message: string, ...items: string[]): PromiseLike<string | undefined>;
    export function showQuickPick<T extends { label: string }>(
      items: readonly T[],
      options?: { placeHolder?: string }
    ): PromiseLike<T | undefined>;
    export function showTextDocument(
      document: TextDocument,
      options?: { preview?: boolean; preserveFocus?: boolean }
    ): PromiseLike<TextEditor>;
    export function createTextEditorDecorationType(options: {
      backgroundColor?: string;
      border?: string;
      isWholeLine?: boolean;
      overviewRulerColor?: string;
    }): TextEditorDecorationType;
    export function onDidChangeActiveTextEditor(listener: (editor: TextEditor | undefined) => any): Disposable;
    export function onDidChangeVisibleTextEditors(listener: (editors: readonly TextEditor[]) => any): Disposable;
  }

  export namespace languages {
    export function getDiagnostics(): Array<[Uri, Diagnostic[]]>;
    export function getDiagnostics(resource: Uri): Diagnostic[];
  }

  export namespace commands {
    export function registerCommand(command: string, callback: (...args: any[]) => any): Disposable;
    export function executeCommand(command: string, ...rest: any[]): PromiseLike<any>;
  }
}
