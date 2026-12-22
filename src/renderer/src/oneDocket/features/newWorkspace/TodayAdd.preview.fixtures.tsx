const press = async (container: HTMLElement) => {
  [...container.querySelectorAll("button")].find(button => button.textContent === "Add workspace")?.click();
  // The dialog is a chunk of its own.
  await new Promise(done => setTimeout(done, 1500));
};

export default [
  { name: "No jobs yet", props: {} },
  { name: "Add workspace pressed", props: {}, prepare: press },
];
