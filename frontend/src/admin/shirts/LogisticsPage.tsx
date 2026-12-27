import { usePageMeta } from '../../utils/usePageMeta';
import PageHero from '../PageHero';
import DeadlineSection from '../ui/DeadlineSection';
import ShirtsPanel from './ShirtsPanel';

/** Participantes e logística: por agora as camisolas. Quem tem `shirts.read`. */
export default function LogisticsPage() {
  usePageMeta('Participantes e logística · Painel ENEI 2027', 'Camisolas por tamanho e quem falta escolher.');

  return (
    <>
      <PageHero title="Participantes e logística">Quantas camisolas pedir e quem ainda não escolheu.</PageHero>
      <ShirtsPanel />
      <DeadlineSection settingKey="shirt_size_change_until" label="Data limite para mudar o tamanho" />
    </>
  );
}
