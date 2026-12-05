// UI Kit text inputs (TextArea, Textfield) call onChange with a change event
// object, so the typed text is at event.target.value. Treating that argument
// as the text itself stores the event object in state, which shows as
// "[object Object]" and fails the "must be text" validation.
//
// This helper accepts either shape so the form works with the event the
// component sends today and with a plain string if that ever changes.
//
// It returns null when the argument holds no usable text, so the caller can
// leave the current value unchanged instead of overwriting it.
export function readTextInputValue(eventOrValue) {
  if (typeof eventOrValue === 'string') {
    return eventOrValue;
  }

  const fromEvent = eventOrValue?.target?.value;

  if (typeof fromEvent === 'string') {
    return fromEvent;
  }

  return null;
}
