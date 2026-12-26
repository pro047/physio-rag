import { expect, test } from 'vitest'

test('1과 2를 더하면 3이어야 한다', () => {
  // Arrange
  const a = 1
  const b = 2

  // Act
  const sum = a + b

  // Assert
  expect(sum).toBe(3)
})
