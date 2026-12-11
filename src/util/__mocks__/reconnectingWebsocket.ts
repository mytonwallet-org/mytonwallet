/** A socket the test connects, drops and feeds by hand. `instances` lists every socket the code under test opened. */
export default class MockReconnectingWebSocket {
  static instances: MockReconnectingWebSocket[] = [];

  isConnected = false;

  send = jest.fn();

  close = jest.fn();

  reconnect = jest.fn();

  #messageListeners: ((message: unknown) => void)[] = [];

  #connectListeners: NoneToVoidFunction[] = [];

  #disconnectListeners: ((isUnexpected: boolean) => void)[] = [];

  url: string;

  constructor(url: string) {
    this.url = url;
    MockReconnectingWebSocket.instances.push(this);
  }

  onMessage(callback: (message: unknown) => void) {
    this.#messageListeners.push(callback);
    return () => undefined;
  }

  onConnect(callback: NoneToVoidFunction) {
    this.#connectListeners.push(callback);
    return () => undefined;
  }

  onDisconnect(callback: (isUnexpected: boolean) => void) {
    this.#disconnectListeners.push(callback);
    return () => undefined;
  }

  connect() {
    this.isConnected = true;
    this.#connectListeners.forEach((callback) => callback());
  }

  disconnect() {
    this.isConnected = false;
    this.#disconnectListeners.forEach((callback) => callback(true));
  }

  receive(message: unknown) {
    this.#messageListeners.forEach((callback) => callback(message));
  }
}
