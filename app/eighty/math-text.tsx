/**
 * A prompt or answer ("1/2 − 3/11", "5/22", "66 × ? = 138.6") with its fractions
 * stacked. A stacked fraction reads out as "1 over 2".
 */
export default function MathText({ text }: { text: string }) {
  // Splitting on a group keeps the fractions, at the odd positions.
  return text.split(/(\d+\/\d+)/).map((part, index) => {
    if (index % 2 === 0) return part;
    const [top, bottom] = part.split("/");
    return (
      <span aria-label={`${top} over ${bottom}`} className="fr" key={index} role="img">
        <i>{top}</i>
        <i>{bottom}</i>
      </span>
    );
  });
}
