import type { Member } from "../../data/Team";
import mascot from "../../assets/mascot.webp";

type Props = Member & { department: string };

export default function TeamMember({ name, role, photo, department }: Props) {
  const hasPhoto = Boolean(photo);
  const caption = department === 'Direção' ? role
    : role === 'Chefe do Departamento' ? `${role} de ${department}`
    : role ? `${role} · ${department}` : department;
  return (
    <li className={`team-member${hasPhoto ? '' : ' team-member--placeholder'}`}>
      <div className="team-member__portrait">
      <img
        src={photo ?? mascot}
        alt={hasPhoto ? name : `Mascote do NEEI como fotografia temporária de ${name}`}
        loading="lazy"
        width={480}
        height={480}
      />
      </div>
      <div className="team-member__caption">
        <h3>{name}</h3>
        {caption && <p>{caption}</p>}
      </div>
    </li>
  );
}
