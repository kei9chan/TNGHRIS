import React from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import AwardLetterDialog from '../../components/evaluation/AwardLetterDialog';
import { useAuth } from '../../hooks/useAuth';

export default function RecognitionLetter() {
    const { awardId } = useParams<{awardId: string}>();
    const { user } = useAuth();
    const navigate = useNavigate();
    if (!awardId || !user) return null;
    return <AwardLetterDialog key={user.id + ':' + awardId} id={awardId} recipientOnly
        onClose={() => navigate('/notifications', {replace: true})}/>;
}
