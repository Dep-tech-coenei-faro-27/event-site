import { usePageMeta } from '../../utils/usePageMeta';
import PageHero from '../PageHero';
import DeadlineSection from '../ui/DeadlineSection';
import RestrictionsPanel from './RestrictionsPanel';

/** Refeições: quem tem restrições alimentares e até quando se podem indicar. Quem tem `meals.read`. */
export default function MealsPage() {
  usePageMeta('Refeições · Painel ENEI 2027', 'Restrições alimentares e o prazo para as indicar.');

  return (
    <>
      <PageHero title="Refeições">Quem tem restrições e o que é preciso preparar.</PageHero>
      <RestrictionsPanel />
      <DeadlineSection settingKey="dietary_closes_at" label="Data limite das restrições alimentares" />
    </>
  );
}
