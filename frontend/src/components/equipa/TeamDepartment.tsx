import type { Department } from "../../data/Team";
import TeamMember from "./TeamMember";

/** Um departamento (`ui-ux/equipa`): cabeçalho com a descrição e a grelha de pessoas, todas com o mesmo formato. */
export default function TeamDepartment({ id, label, eyebrow, title, description, members }: Department) {
  const titleId = `${id}-title`;
  return (
    <section id={id} className="section team-department" aria-labelledby={titleId}>
      <div className="container team-department__layout">
        <header className="team-department__header">
          <div>
            <p className="eyebrow">Departamento de {eyebrow}</p>
            <h2 id={titleId}>{title}</h2>
          </div>
          <p>{description}</p>
        </header>
        <ul className="team-members" aria-label={label}>
          {/* Duas pessoas podem ter o mesmo nome: a posição distingue-as. */}
          {members.map((member, index) => (
            <TeamMember key={`${id}-${index}-${member.name}`} {...member} department={label} />
          ))}
        </ul>
      </div>
    </section>
  );
}
