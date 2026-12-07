export default function arePropsShallowEqual(currentProps: AnyLiteral, newProps: AnyLiteral) {
  if (currentProps === newProps) {
    return true;
  }

  // `for...in` avoids allocating key arrays and visits the same keys as `Object.keys` for plain objects
  let currentKeysLength = 0;
  for (const key in currentProps) {
    if (currentProps[key] !== newProps[key]) {
      return false;
    }

    currentKeysLength++;
  }

  let newKeysLength = 0;
  for (const key in newProps) {
    // A key added in place of a removed one keeps the count equal, so its value is compared too
    if (newProps[key] !== currentProps[key]) {
      return false;
    }

    newKeysLength++;
  }

  return currentKeysLength === newKeysLength;
}

export function logUnequalProps(currentProps: AnyLiteral, newProps: AnyLiteral, msg: string, debugKey = '') {
  const currentKeys = Object.keys(currentProps);
  const currentKeysLength = currentKeys.length;
  const newKeysLength = Object.keys(newProps).length;

  if (currentKeysLength !== newKeysLength) {
    // eslint-disable-next-line no-console
    console.log(`${msg} LENGTH`);
    return;
  }

  // eslint-disable-next-line no-console
  console.log(msg);
  currentKeys.forEach((prop) => {
    if (currentProps[prop] !== newProps[prop]) {
      // eslint-disable-next-line no-console
      console.log(debugKey, prop, ':', currentProps[prop], '=>', newProps[prop]);
    }
  });
}
