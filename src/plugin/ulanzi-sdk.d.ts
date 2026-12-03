declare module "*vendor/ulanzi-api/index.js" {
  type AddMessage = import("./controller.js").AddMessage;
  type ClearMessage = import("./controller.js").ClearMessage;
  type ContextMessage = import("./controller.js").ContextMessage;
  type SetActiveMessage = import("./controller.js").SetActiveMessage;
  type SettingsMessage = import("./controller.js").SettingsMessage;
  type UlanziImageOptions = import("./controller.js").UlanziImageOptions;

  export default class UlanziApi {
    connect(uuid: string, port?: number, address?: string): void;
    setImage(context: string, options: UlanziImageOptions): void;
    setBaseDataIcon(context: string, data: string, text: string): void;
    getSettings(context: string): void;
    getGlobalSettings(): void;
    logMessage(message: string, level?: string): void;
    onConnected(listener: () => void): this;
    onAdd(listener: (message: AddMessage) => void): this;
    onSetActive(listener: (message: SetActiveMessage) => void): this;
    onDidReceiveSettings(listener: (message: SettingsMessage) => void): this;
    onDidReceiveGlobalSettings(listener: (message: { settings?: unknown }) => void): this;
    onKeyDown(listener: (message: ContextMessage) => void): this;
    onKeyUp(listener: (message: ContextMessage) => void): this;
    onRun(listener: (message: ContextMessage) => void): this;
    onClear(listener: (message: ClearMessage) => void): this;
    onClose(listener: () => void): this;
    onError(listener: (error: string) => void): this;
  }
}
