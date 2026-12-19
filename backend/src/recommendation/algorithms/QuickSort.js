/**
 * Sorts an array in place using iterative QuickSort.
 *
 * Input: Array of values and a comparator returning a negative, zero, or positive number
 * Output: The same array, sorted according to the comparator
 * Complexity: Average O(N log N), worst case O(N^2)
 * Example: quickSort([3, 1, 2], (left, right) => left - right) -> [1, 2, 3]
 */
export function quickSort(values, compare) {
  if (values.length < 2) return values;

  const pendingRanges = [[0, values.length - 1]];
  while (pendingRanges.length > 0) {
    let [low, high] = pendingRanges.pop();

    while (low < high) {
      const pivot = values[Math.floor((low + high) / 2)];
      let left = low;
      let right = high;

      while (left <= right) {
        while (compare(values[left], pivot) < 0) left += 1;
        while (compare(values[right], pivot) > 0) right -= 1;
        if (left <= right) {
          [values[left], values[right]] = [values[right], values[left]];
          left += 1;
          right -= 1;
        }
      }

      if (right - low < high - left) {
        if (left < high) pendingRanges.push([left, high]);
        high = right;
      } else {
        if (low < right) pendingRanges.push([low, right]);
        low = left;
      }
    }
  }

  return values;
}