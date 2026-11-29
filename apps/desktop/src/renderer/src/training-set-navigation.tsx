import { createContext, useContext, type ReactNode } from 'react';

// How the training set links of the detail dialog reach the Training sets screen: the shell provides the function,
// a link without a provider shows plain text.

/** Opens a training set on its screen once the leave guard agreed. */
type OpenTrainingSet = (setId: string) => void;

const OpenTrainingSetContext = createContext<OpenTrainingSet | undefined>(undefined);

/** The props of {@link OpenTrainingSetProvider}. */
interface ProviderProps {
  /** Opens a set on the Training sets screen. */
  onOpenSet: OpenTrainingSet;
  /** The screens below. */
  children: ReactNode;
}

/**
 * Provides the function that opens a training set.
 *
 * @param props the function and the screens below
 * @returns the provider
 */
export function OpenTrainingSetProvider({ onOpenSet, children }: ProviderProps) {
  return <OpenTrainingSetContext.Provider value={onOpenSet}>{children}</OpenTrainingSetContext.Provider>;
}

/**
 * The function that opens a training set.
 *
 * @returns the function; undefined outside a provider
 */
export function useOpenTrainingSet(): OpenTrainingSet | undefined {
  return useContext(OpenTrainingSetContext);
}
