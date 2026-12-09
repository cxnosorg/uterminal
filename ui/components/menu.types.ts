export interface MenuAction {
  label: string;
  disabled?: boolean;
  run: () => void | Promise<unknown>;
}
export interface MenuState {
  x: number;
  y: number;
  focusVisible?: boolean;
  actions: readonly MenuAction[];
  after?: () => void;
}
