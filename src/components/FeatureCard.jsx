
import { Link } from 'react-router-dom';

function FeatureCard({ icon: Icon, title, description, color, link }) {
  return (
    <Link to={link} className="feature-card-link">
      <article className="feature-card">
        <div
          className="feature-icon"
          style={{ '--feature-color': color }}
        >
          <Icon size={27} />
        </div>

        <h3>{title}</h3>

        <p>{description}</p>
      </article>
    </Link>
  );
}

export default FeatureCard;
