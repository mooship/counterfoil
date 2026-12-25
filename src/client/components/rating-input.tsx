import { useId } from 'react';
import { formatNumber } from '../i18n/locale.ts';
import * as styles from './rating-input.css.ts';

const ratings = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

type RatingInputProps = {
  label: string;
  name: string;
  value: number | null;
  onValueChange: (value: number) => void;
};

export function RatingInput({ label, name, value, onValueChange }: RatingInputProps) {
  const labelId = useId();

  return (
    <div className={styles.group}>
      <p id={labelId} className={styles.label}>
        {label}
      </p>
      <div className={styles.options} role="radiogroup" aria-labelledby={labelId}>
        {ratings.map((rating) => (
          <label key={rating} className={styles.option}>
            <input
              type="radio"
              className={styles.input}
              name={name}
              value={rating}
              checked={value === rating}
              onChange={() => onValueChange(rating)}
            />
            {formatNumber(rating)}
          </label>
        ))}
      </div>
    </div>
  );
}
