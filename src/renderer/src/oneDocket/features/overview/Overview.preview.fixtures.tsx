export default [1, 2, 3, 4, 6, 12].map((count) => ({
  name: count === 1 ? 'One thread' : count + ' threads',
  props: { count }
}))
