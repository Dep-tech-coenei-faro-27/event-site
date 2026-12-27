import { personPath } from '../routes';
import { useAdmin } from '../useAdmin';
import OriginLink from './OriginLink';

interface PersonListProps {
  /** O nome da lista, para quem não a vê. */
  label: string;
  people: readonly { userId: number; name: string; detail: string }[];
  /** O texto do «voltar» da ficha. */
  backLabel: string;
}

/** Uma linha por pessoa: o nome, o que interessa nesta página e a ligação à ficha. */
export default function PersonList({ label, people, backLabel }: PersonListProps) {
  const { can } = useAdmin();
  return (
    <ul className="adm-list-people" aria-label={label}>
      {people.map((person) => (
        <li key={person.userId}>
          <strong>{person.name}</strong>
          <span>{person.detail}</span>
          {can('people.search') && (
            <OriginLink to={personPath(person.userId)} backLabel={backLabel} className="adm-link">
              Ver ficha<span className="sr-only">: {person.name}</span>
            </OriginLink>
          )}
        </li>
      ))}
    </ul>
  );
}
