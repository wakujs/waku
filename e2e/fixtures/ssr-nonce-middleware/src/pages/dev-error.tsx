export default function DevErrorPage() {
  if (import.meta.env.DEV) {
    throw new Error('page error');
  }
  return null;
}

export const getConfig = async () => {
  return {
    render: 'static',
  } as const;
};
