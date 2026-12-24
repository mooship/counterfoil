import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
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
      <RadioGroup
        className={styles.options}
        aria-labelledby={labelId}
        name={name}
        value={value}
        onValueChange={(rating) => onValueChange(Number(rating))}
      >
        {ratings.map((rating) => (
          <Radio.Root key={rating} className={styles.option} value={rating}>
            {formatNumber(rating)}
          </Radio.Root>
        ))}
      </RadioGroup>
    </div>
  );
}
