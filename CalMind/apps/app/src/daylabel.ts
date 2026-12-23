/** A day heading from core (the widget's capitals) as a phone writes it: "Today · Dec 23". The wide layout keeps the capitals. */
export const dayLabelFor = (heading: string, phone: boolean) => (phone ? heading.replace(/\B[A-Z]+/g, (rest) => rest.toLowerCase()) : heading);
